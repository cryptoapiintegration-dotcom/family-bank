package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/firmachain/firmachain/internal/familyapi"
)

func main() {
	cfg, err := familyapi.LoadConfigFromEnv()
	if err != nil {
		log.Fatalf("invalid configuration: %v", err)
	}
	if err := familyapi.InitBech32ConfigWithPrefix(cfg.AddressPrefix); err != nil {
		log.Fatalf("bech32 config init failed: %v", err)
	}

	masterKey, err := familyapi.LoadOrGenerateMasterKey(cfg.WalletMasterKey, cfg.DataDir)
	if err != nil {
		log.Fatalf("master key init failed: %v", err)
	}

	store, err := familyapi.OpenStore(cfg.DBPath)
	if err != nil {
		log.Fatalf("sqlite open failed: %v", err)
	}
	defer func() { _ = store.Close() }()

	chain := familyapi.NewHTTPChainClient(cfg.ChainID, cfg.ChainRPCURL, cfg.ChainRESTURL)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	boot, err := familyapi.EnsureChainBootstrapped(ctx, cfg, store, chain, masterKey)
	if err != nil {
		log.Fatalf("chain bootstrap failed: %v", err)
	}

	indexer := familyapi.NewIndexer(store, chain)
	if err := indexer.SyncOnce(ctx); err != nil {
		log.Printf("initial indexer sync warning: %v", err)
	}

	go func() {
		ticker := time.NewTicker(cfg.IndexerInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := indexer.SyncOnce(ctx); err != nil {
					log.Printf("indexer sync error: %v", err)
				}
			}
		}
	}()

	srv := familyapi.NewServer(cfg, store, chain, indexer, boot, masterKey)
	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("family-api listening on %s (chain=%s contract=%s)", cfg.ListenAddr, cfg.ChainID, boot.ContractAddr)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	<-ctx.Done()
	log.Printf("shutting down family-api...")
	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutCtx)
	os.Exit(0)
}
