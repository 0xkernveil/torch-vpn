package main

import (
	"context"
	"fmt"
	"io"
	"math"
	"time"

	C "github.com/metacubex/mihomo/constant"
	"github.com/metacubex/mihomo/tunnel/statistic"
)

// The engine's global manager also counts DIRECT. Attach independent trackers
// at the VPN outbound only. Totals include short-lived connections that close
// between ticks. URLTest still uses the embedded proxy, outside the meter.
type meteredProxy struct {
	C.Proxy
	meter statistic.Manager
}

func meterVPN(proxies map[string]C.Proxy) *statistic.Manager {
	p := &meteredProxy{Proxy: proxies["TORCH"]}
	proxies["TORCH"] = p
	return &p.meter
}

func (p *meteredProxy) DialContext(ctx context.Context, meta *C.Metadata) (C.Conn, error) {
	conn, err := p.Proxy.DialContext(ctx, meta)
	if err != nil {
		return nil, err
	}
	return statistic.NewTCPTracker(conn, &p.meter, meta, nil, 0, 0, true), nil
}

func (p *meteredProxy) ListenPacketContext(ctx context.Context, meta *C.Metadata) (C.PacketConn, error) {
	conn, err := p.Proxy.ListenPacketContext(ctx, meta)
	if err != nil {
		return nil, err
	}
	return statistic.NewUDPTracker(conn, &p.meter, meta, nil, 0, 0, true), nil
}

func reportTraffic(ctx context.Context, w io.Writer, meter *statistic.Manager) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	lastUp, lastDown := meter.Total()
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			up, down := meter.Total()
			now := time.Now()
			seconds := now.Sub(last).Seconds()
			if seconds <= 0 {
				continue
			}
			_, err := fmt.Fprintf(w, "traffic %.0f %.0f\n", math.Round(float64(down-lastDown)/seconds), math.Round(float64(up-lastUp)/seconds))
			if err != nil {
				return
			}
			lastUp, lastDown, last = up, down, now
		}
	}
}
