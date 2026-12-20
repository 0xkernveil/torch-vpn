//go:build darwin || windows

package main

import (
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"testing"

	"github.com/metacubex/mihomo/component/process"
)

// Ask the routing engine to identify actual sockets, without creating any routes.
func TestProcessLookup(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	me, err := os.Stat(exe)
	if err != nil {
		t.Fatal(err)
	}
	check := func(t *testing.T, proto string, port int) {
		_, p, err := process.FindProcessName(proto, netip.MustParseAddr("127.0.0.1"), port)
		if err != nil {
			t.Fatal(err)
		}
		got, err := os.Stat(p)
		if err != nil || !os.SameFile(me, got) {
			t.Fatalf("expected test process, got %s", filepath.Base(p))
		}
	}
	t.Run("UDP", func(t *testing.T) {
		s, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		check(t, process.UDP, s.LocalAddr().(*net.UDPAddr).Port)
	})
	t.Run("TCP", func(t *testing.T) {
		l, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer l.Close()
		s, err := net.Dial("tcp4", l.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		defer s.Close()
		check(t, process.TCP, s.LocalAddr().(*net.TCPAddr).Port)
	})
}
