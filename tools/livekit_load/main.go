//go:build ignore

// TR Live — LiveKit oda kapasitesi yük testi (gerçek WebRTC ses trafiği).
// livekit-cli v2.20.2'nin pkg/loadtester paketini kullanan küçük sarmalayıcı; README.md'deki adımlarla derlenir.
// Yalnızca YEREL/test LiveKit sunucusuna karşı çalıştırın. Canlı sunucuya karşı ÇALIŞTIRMAYIN.
package main

import (
	"context"
	"flag"
	"os"
	"time"

	"github.com/livekit/livekit-cli/v2/pkg/loadtester"
	"github.com/livekit/livekit-cli/v2/pkg/util"
)

func main() {
	url := flag.String("url", "ws://127.0.0.1:7880", "test sunucusu")
	room := flag.String("room", "trload", "oda adı")
	pubs := flag.Int("audio", 10, "sürekli konuşan mikrofon sayısı")
	subs := flag.Int("subs", 100, "dinleyici sayısı (her biri tüm mikrofonlara abone)")
	dur := flag.Duration("dur", 60*time.Second, "süre")
	rate := flag.Float64("rate", 25, "saniyede katılan kişi")
	flag.Parse()
	util.SetDefault(&util.Printer{Out: os.Stdout, Err: os.Stderr})
	t := loadtester.NewLoadTest(loadtester.Params{
		AudioPublishers: *pubs, Subscribers: *subs, Duration: *dur, NumPerSecond: *rate,
		TesterParams: loadtester.TesterParams{
			URL: *url, APIKey: os.Getenv("LK_API_KEY"), APISecret: os.Getenv("LK_API_SECRET"),
			Room: *room, IdentityPrefix: "t", Subscribe: true,
			Layout: loadtester.LayoutGrid4x4, // 16'ya kadar ize abone olur: uygulama gibi 10 mikrofonun hepsini dinler
		},
	})
	if err := t.Run(context.Background()); err != nil {
		panic(err)
	}
}
