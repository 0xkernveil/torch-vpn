// Torch's one-session network helper. No daemon or remote control API.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/hub/executor"
	"github.com/metacubex/mihomo/listener"
	"github.com/metacubex/mihomo/log"
	"github.com/metacubex/mihomo/tunnel"
)

const maxSize = 2 << 20

func digest(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// Never put the VPN configuration in arguments, environment variables or files.
// The UI supplies a one-use credential via a private file. The two hashes bind
// both the credential and the exact configuration to this elevation request.
func receive(args []string) (net.Conn, []byte, error) {
	port, err := strconv.ParseUint(args[0], 10, 16)
	if err != nil {
		return nil, nil, err
	}
	f, err := os.Open(args[1])
	if err != nil {
		return nil, nil, err
	}
	token, err := io.ReadAll(io.LimitReader(f, 65))
	f.Close()
	if err != nil || len(token) != 64 || digest(token) != args[2] {
		return nil, nil, fmt.Errorf("invalid session")
	}
	c, err := net.DialTimeout("tcp4", fmt.Sprintf("127.0.0.1:%d", port), 3*time.Second)
	if err != nil {
		return nil, nil, err
	}
	c.SetDeadline(time.Now().Add(5 * time.Second))
	fmt.Fprintf(c, "%s\n", token)
	data, err := bufio.NewReader(io.LimitReader(c, maxSize)).ReadBytes('\n')
	if err != nil || digest(data) != args[3] {
		c.Close()
		return nil, nil, fmt.Errorf("invalid payload")
	}
	c.SetDeadline(time.Time{})
	return c, data, nil
}

func check(data []byte, paths []string) bool {
	cfg, err := executor.ParseWithBytes(data)
	if err != nil || cfg.Proxies["TORCH"] == nil || !cfg.General.Tun.Enable {
		return false
	}
	for _, path := range paths {
		for _, rule := range cfg.Rules {
			if ok, name := rule.Match(&C.Metadata{ProcessPath: path}, C.RuleMatchHelper{}); ok {
				fmt.Println(name)
				break
			}
		}
	}
	return true
}

func probe(ctx context.Context) bool {
	proxy := tunnel.Proxies()["TORCH"]
	if proxy == nil {
		return false
	}
	for _, url := range []string{"https://1.1.1.1/", "https://www.gstatic.com/generate_204"} {
		attempt, cancel := context.WithTimeout(ctx, 6*time.Second)
		_, err := proxy.URLTest(attempt, url, nil)
		cancel()
		if err == nil {
			return true
		}
		if ctx.Err() != nil {
			break
		}
	}
	return false
}

func serve(c net.Conn, data []byte) {
	defer c.Close()
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	go func() { var b [1]byte; c.Read(b[:]); cancel() }()
	cfg, err := executor.ParseWithBytes(data)
	if err != nil || cfg.Proxies["TORCH"] == nil || !cfg.General.Tun.Enable {
		fmt.Fprintln(c, "config")
		return
	}
	cfg.General.LogLevel = log.SILENT
	if ctx.Err() != nil {
		return
	}
	defer executor.Shutdown()
	meter := meterVPN(cfg.Proxies)
	executor.ApplyConfig(cfg, true)
	if !listener.GetTunConf().Enable {
		fmt.Fprintln(c, "tun")
		return
	}
	fmt.Fprintln(c, "checking")
	started := false
	for ctx.Err() == nil {
		if !probe(ctx) {
			if ctx.Err() == nil {
				fmt.Fprintln(c, "offline")
			}
			return
		}
		fmt.Fprintln(c, "online")
		if !started {
			started = true
			go reportTraffic(ctx, c, meter)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(60 * time.Second):
		}
	}
}

func run() bool {
	log.SetLevel(log.SILENT)
	os.Setenv("SKIP_SYSTEM_IPV6_CHECK", "true")
	dir, err := os.MkdirTemp("", "torch-core-")
	if err != nil {
		return false
	}
	defer os.RemoveAll(dir)
	C.SetHomeDir(dir)
	if len(os.Args) >= 2 && os.Args[1] == "--check" {
		data, err := io.ReadAll(io.LimitReader(os.Stdin, maxSize))
		return err == nil && check(data, os.Args[2:])
	}
	if len(os.Args) != 5 {
		return false
	}
	c, data, err := receive(os.Args[1:])
	if err != nil {
		return false
	}
	serve(c, data)
	return true
}
func main() {
	if !run() {
		os.Exit(1)
	}
}
