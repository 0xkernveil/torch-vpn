package main

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	awg3 "github.com/metacubex/amneziawg-go/device"
	awg "github.com/metacubex/amneziawg-go/device_v1"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/hub/executor"
	"github.com/metacubex/mihomo/log"
	"github.com/metacubex/wireguard-go/conn"
	"github.com/metacubex/wireguard-go/device"
	"github.com/metacubex/wireguard-go/tun"
)

// The standard bind listens on all interfaces. Restrict the test peer to a
// random loopback port and only reply to authenticated clients on loopback.
type localBind struct {
	conn.StdNetBind
	socket *net.UDPConn
}

func (b *localBind) Open(port uint16) ([]conn.ReceiveFunc, uint16, error) {
	s, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: int(port)})
	if err != nil {
		return nil, 0, err
	}
	b.socket = s
	receive := func(packets [][]byte, sizes []int, endpoints []conn.Endpoint) (int, error) {
		n, addr, err := s.ReadFromUDPAddrPort(packets[0])
		if err != nil {
			return 0, err
		}
		sizes[0] = n
		endpoints[0] = &conn.StdNetEndpoint{AddrPort: addr}
		return 1, nil
	}
	return []conn.ReceiveFunc{receive}, s.LocalAddr().(*net.UDPAddr).AddrPort().Port(), nil
}

func (b *localBind) BatchSize() int { return 1 }

func (b *localBind) Close() error {
	if b.socket != nil {
		return b.socket.Close()
	}
	return nil
}

func (b *localBind) Send(packets [][]byte, endpoint conn.Endpoint) error {
	addr := endpoint.(*conn.StdNetEndpoint).AddrPort
	if !addr.Addr().IsLoopback() {
		return fmt.Errorf("non-local WireGuard peer")
	}
	for _, packet := range packets {
		if _, err := b.socket.WriteToUDPAddrPort(packet, addr); err != nil {
			return err
		}
	}
	return nil
}

// Packets inside the remote end of the tunnel never reach an OS interface.
type memoryTun struct {
	events  chan tun.Event
	in, out chan []byte
}

func (m *memoryTun) File() *os.File           { return nil }
func (m *memoryTun) Events() <-chan tun.Event { return m.events }
func (m *memoryTun) Name() (string, error)    { return "in-memory", nil }
func (m *memoryTun) MTU() (int, error)        { return 1408, nil }
func (m *memoryTun) BatchSize() int           { return 1 }
func (m *memoryTun) Close() error             { close(m.events); return nil }

func (m *memoryTun) Read(bufs [][]byte, sizes []int, offset int) (int, error) {
	select {
	case p := <-m.out:
		sizes[0] = copy(bufs[0][offset:], p)
		return 1, nil
	case <-m.events:
		return 0, os.ErrClosed
	}
}

func (m *memoryTun) Write(bufs [][]byte, offset int) (int, error) {
	for i, b := range bufs {
		select {
		case m.in <- bytes.Clone(b[offset:]):
		case <-m.events:
			return i, os.ErrClosed
		}
	}
	return len(bufs), nil
}

type serverDevice interface {
	IpcSet(string) error
	Up() error
	Close()
}

func TestLoopback(t *testing.T) {
	defer log.SetLevel(log.Level())
	defer C.SetHomeDir(C.Path.HomeDir())
	log.SetLevel(log.SILENT)
	C.SetHomeDir(t.TempDir())
	const legacy = "s1=17\ns2=11\nh1=101\nh2=102\nh3=103\nh4=104\n"
	const ranges = "s1=17\ns2=18\ns3=19\ns4=20\nh1=101-110\nh2=201-210\nh3=301-310\nh4=401-410\n"
	t.Run("WireGuard", func(t *testing.T) { checkLoopback(t, "", false) })
	t.Run("AmneziaWG1", func(t *testing.T) { checkLoopback(t, legacy, false) })
	t.Run("AmneziaWG2", func(t *testing.T) { checkLoopback(t, ranges, false) })
	t.Run("AmneziaWG3", func(t *testing.T) { checkLoopback(t, ranges, true) })
}

func checkLoopback(t *testing.T, options string, v3 bool) {
	key := func() *ecdh.PrivateKey {
		k, err := ecdh.X25519().GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		return k
	}
	server, client := key(), key()
	psk := make([]byte, 32)
	rand.Read(psk)
	bind := &localBind{}
	m := &memoryTun{make(chan tun.Event), make(chan []byte, 1), make(chan []byte, 1)}
	logger := device.NewLogger(device.LogLevelSilent, "")
	var peer serverDevice
	b64 := base64.StdEncoding.EncodeToString
	serverOptions := options
	switch {
	case v3:
		headerKey := make([]byte, 32)
		rand.Read(headerKey)
		serverOptions += fmt.Sprintf("header_protection_key=%x\n", headerKey)
		options += "HeaderProtectionKey=" + b64(headerKey) + "\n"
		peer = awg3.NewDevice(m, bind, logger, 1)
	case options == "":
		peer = device.NewDevice(m, bind, logger, 1)
	default:
		peer = awg.NewDevice(m, bind, logger, 1)
	}
	defer peer.Close()
	config := fmt.Sprintf("private_key=%x\n%spublic_key=%x\npreshared_key=%x\nallowed_ip=10.42.0.2/32\n",
		server.Bytes(), serverOptions, client.PublicKey().Bytes(), psk)
	if err := peer.IpcSet(config); err != nil {
		t.Fatal("server configuration rejected")
	}
	if err := peer.Up(); err != nil {
		t.Fatal(err)
	}

	// Use the same import and configuration code as Electron. The temporary
	// client credentials travel over stdin, never argv or a configuration file.
	profile := fmt.Sprintf("[Interface]\nPrivateKey=%s\nAddress=10.42.0.2/32\nDNS=10.42.0.1\n%s[Peer]\nPublicKey=%s\nPresharedKey=%s\nEndpoint=%s\nAllowedIPs=0.0.0.0/0\n",
		b64(client.Bytes()), options, b64(server.PublicKey().Bytes()), b64(psk), bind.socket.LocalAddr())
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "-e", `
		const { parseProfile } = require('../lib/profile.cjs');
		const { buildConfig } = require('../lib/routing.cjs');
		const profile = parseProfile(require('node:fs').readFileSync(0,'utf8'));
		process.stdout.write(JSON.stringify(buildConfig(profile, {mode:'all'}, process.platform === 'win32' ? 'win32' : 'darwin')));
	`)
	cmd.Stdin = strings.NewReader(profile)
	data, err := cmd.Output()
	if err != nil {
		t.Fatalf("profile import failed: %v", err)
	}
	// Parse without ApplyConfig: no system routes, resolver or TUN are changed.
	cfg, err := executor.ParseWithBytes(data)
	if err != nil {
		t.Fatal("core rejected the generated configuration")
	}
	meter := meterVPN(cfg.Proxies)
	proxy := cfg.Proxies["TORCH"]
	if proxy == nil || !proxy.SupportUDP() {
		t.Fatal("missing TORCH UDP outbound")
	}
	defer proxy.Close()
	meta := &C.Metadata{NetWork: C.UDP, DstIP: netip.MustParseAddr("10.42.0.1"), DstPort: 7000}
	pc, err := proxy.ListenPacketContext(ctx, meta)
	if err != nil {
		t.Fatal(err)
	}
	defer pc.Close()
	var sent int64
	deadline, _ := ctx.Deadline()
	if err := pc.SetDeadline(deadline); err != nil {
		t.Fatal(err)
	}
	payload := []byte("torch loopback")
	// Userspace devices start asynchronously. Retry the UDP probe until the peer
	// receives it or the bounded test context expires.
	var packet []byte
	for packet == nil {
		sent += int64(len(payload))
		if _, err := pc.WriteTo(payload, meta.UDPAddr()); err != nil {
			t.Fatal(err)
		}
		select {
		case packet = <-m.in:
		case <-time.After(150 * time.Millisecond):
		case <-ctx.Done():
			t.Fatal("no decrypted datagram at peer")
		}
	}
	if len(packet) != 28+len(payload) || packet[0] != 0x45 || packet[9] != 17 ||
		!net.IP(packet[12:16]).Equal(net.IPv4(10, 42, 0, 2)) ||
		!net.IP(packet[16:20]).Equal(net.IPv4(10, 42, 0, 1)) ||
		binary.BigEndian.Uint16(packet[22:24]) != 7000 || !bytes.Equal(packet[28:], payload) {
		t.Fatal("unexpected datagram at peer")
	}
	// Swapping source and destination leaves IPv4 and UDP checksums intact.
	for i := 12; i < 16; i++ {
		packet[i], packet[i+4] = packet[i+4], packet[i]
	}
	for i := 20; i < 22; i++ {
		packet[i], packet[i+2] = packet[i+2], packet[i]
	}
	// The first UDP echo can also be dropped during startup (seen with AWG3).
	// Require an actual decrypted reply, not delivery on the first attempt.
	buf := make([]byte, 1024)
	for {
		select {
		case m.out <- packet:
		case <-ctx.Done():
			t.Fatal("no reply at TORCH")
		}
		if err := pc.SetReadDeadline(time.Now().Add(150 * time.Millisecond)); err != nil {
			t.Fatal(err)
		}
		n, addr, err := pc.ReadFrom(buf)
		if os.IsTimeout(err) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if addr.String() != meta.UDPAddr().String() || !bytes.Equal(buf[:n], payload) {
			t.Fatal("unexpected UDP echo at TORCH")
		}
		break
	}
	if up, down := meter.Total(); up != sent || down != int64(len(payload)) {
		t.Fatalf("VPN counters got up=%d down=%d, expected %d and %d", up, down, sent, len(payload))
	}
}
