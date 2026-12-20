package main

import (
	"context"
	"io"
	"net"
	"net/netip"
	"testing"
	"time"

	"github.com/metacubex/mihomo/adapter"
	"github.com/metacubex/mihomo/adapter/outbound"
	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/tunnel/statistic"
)

// Use two loopback TCP outbounds to isolate the meter from the underlying
// transport. Only the outbound registered under TORCH should be counted.
func TestMeterOnlyCountsVPN(t *testing.T) {
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	proxies := map[string]C.Proxy{"DIRECT": adapter.NewProxy(outbound.NewDirect()), "TORCH": adapter.NewProxy(outbound.NewDirectWithOption(outbound.DirectOption{Name: "TORCH"}))}
	meter := meterVPN(proxies)
	for _, name := range []string{"DIRECT", "TORCH", "DIRECT"} {
		meta := &C.Metadata{NetWork: C.TCP, DstIP: netip.MustParseAddr("127.0.0.1"), DstPort: uint16(l.Addr().(*net.TCPAddr).Port)}
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		remote, err := proxies[name].DialContext(ctx, meta)
		cancel()
		if err != nil {
			t.Fatal(err)
		}
		conn := statistic.NewTCPTracker(remote, statistic.DefaultManager, meta, nil, 0, 0, true)
		peer, err := l.Accept()
		if err != nil {
			t.Fatal(err)
		}
		conn.SetDeadline(time.Now().Add(2 * time.Second))
		peer.SetDeadline(time.Now().Add(2 * time.Second))
		if _, err = conn.Write([]byte("ping")); err != nil {
			t.Fatal(err)
		}
		if _, err = io.ReadFull(peer, make([]byte, 4)); err != nil {
			t.Fatal(err)
		}
		if _, err = peer.Write([]byte("pong!")); err != nil {
			t.Fatal(err)
		}
		if _, err = io.ReadFull(conn, make([]byte, 5)); err != nil {
			t.Fatal(err)
		}
		conn.Close()
		peer.Close()
	}
	if up, down := meter.Total(); up != 4 || down != 5 {
		t.Fatalf("expected 4 bytes up and 5 down after close, got %d and %d", up, down)
	}
}
