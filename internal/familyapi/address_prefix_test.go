package familyapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/cosmos/cosmos-sdk/types/bech32"
)

func makeTestBech32(t *testing.T, prefix, seed string) string {
	t.Helper()
	h := sha256.Sum256([]byte(seed))
	addr, err := bech32.ConvertAndEncode(prefix, h[:20])
	if err != nil {
		t.Fatalf("ConvertAndEncode(%q): %v", prefix, err)
	}
	return addr
}

func TestLoadConfigFromEnvAddressPrefix(t *testing.T) {
	orig, had := os.LookupEnv("ADDRESS_PREFIX")
	t.Cleanup(func() {
		if had {
			_ = os.Setenv("ADDRESS_PREFIX", orig)
		} else {
			_ = os.Unsetenv("ADDRESS_PREFIX")
		}
	})

	_ = os.Unsetenv("ADDRESS_PREFIX")
	cfg, err := LoadConfigFromEnv()
	if err != nil {
		t.Fatalf("LoadConfigFromEnv unset: %v", err)
	}
	if cfg.AddressPrefix != "fbank" {
		t.Fatalf("expected default AddressPrefix=fbank, got %q", cfg.AddressPrefix)
	}

	_ = os.Setenv("ADDRESS_PREFIX", "home")
	cfg, err = LoadConfigFromEnv()
	if err != nil || cfg.AddressPrefix != "home" {
		t.Fatalf("expected home, got (%q, %v)", cfg.AddressPrefix, err)
	}

	for _, bad := range []string{"", "   ", "HOME", "1home", "bad-prefix", "a", "a2345678901234567"} {
		_ = os.Setenv("ADDRESS_PREFIX", bad)
		if _, err := LoadConfigFromEnv(); err == nil {
			t.Errorf("expected LoadConfigFromEnv error for ADDRESS_PREFIX=%q", bad)
		}
	}
}

func TestValidatePayURLAndIBANAcrossPrefixes(t *testing.T) {
	prefixes := []string{"ab", "home", "fbank", "family", "a234567890123456"}
	for _, p := range prefixes {
		t.Run(p, func(t *testing.T) {
			addr := makeTestBech32(t, p, "wallet-"+p)
			if len(addr) != len(p)+39 {
				t.Fatalf("expected addr length %d for prefix %q, got %d (%s)", len(p)+39, p, len(addr), addr)
			}
			if !ValidateBech32AddressForPrefix(addr, p) {
				t.Fatalf("expected %q to be valid for prefix %q", addr, p)
			}
			// Reject mismatched prefixes (e.g. firma1 or another prefix)
			otherPrefix := "firma"
			if p == "firma" {
				otherPrefix = "home"
			}
			otherAddr := makeTestBech32(t, otherPrefix, "wallet-"+p)
			if ValidateBech32AddressForPrefix(otherAddr, p) {
				t.Fatalf("expected %q (prefix %q) to fail for active prefix %q", otherAddr, otherPrefix, p)
			}

			// Build & Parse payment URL round-trip
			webURL, customURI, perr := BuildPaymentURLWithPrefix("http://127.0.0.1:8080", p, BuildPayURLRequest{
				To:       addr,
				Currency: "RUB",
				Amount:   "125.50",
				Memo:     "Тест префикса",
			})
			if perr != nil {
				t.Fatalf("BuildPaymentURLWithPrefix(%q): %v", p, perr)
			}
			parsedWeb, errWeb := ParsePaymentURLWithPrefix(webURL, p)
			parsedURI, errURI := ParsePaymentURLWithPrefix(customURI, p)
			if errWeb != nil || errURI != nil {
				t.Fatalf("ParsePaymentURLWithPrefix(%q) failed: %v / %v", p, errWeb, errURI)
			}
			if parsedWeb.To != addr || parsedURI.To != addr || parsedWeb.AmountRaw != 12550 {
				t.Fatalf("roundtrip mismatch: %+v / %+v", parsedWeb, parsedURI)
			}

			// Parse must reject mismatched prefix and mention active <prefix>1...
			_, badErr := ParsePaymentURLWithPrefix("/pay?v=1&to="+otherAddr+"&currency=RUB", p)
			if badErr == nil || badErr.Code != "invalid_recipient" {
				t.Fatalf("expected invalid_recipient for %q under prefix %q, got %+v", otherAddr, p, badErr)
			}
			if !strings.Contains(badErr.Message, p+"1...") {
				t.Fatalf("expected error message to mention %s1..., got %q", p, badErr.Message)
			}

			// IBAN derivation & validation for any valid prefix
			iban, err := DeriveIBANForPrefix(addr, DefaultRubDenom, p)
			if err != nil {
				t.Fatalf("DeriveIBANForPrefix(%q): %v", p, err)
			}
			if _, err := ValidateIBAN(iban); err != nil {
				t.Fatalf("ValidateIBAN(%q): %v", iban, err)
			}
			if _, err := DeriveIBANForPrefix(otherAddr, DefaultRubDenom, p); err == nil {
				t.Fatalf("expected DeriveIBANForPrefix to reject %q under prefix %q", otherAddr, p)
			}
		})
	}
}

func TestBootstrapRejectsAddressPrefixMismatch(t *testing.T) {
	ctx := context.Background()

	t.Run("saved_app_settings_address_prefix_mismatch", func(t *testing.T) {
		store, err := OpenStore(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		if err := store.SetSetting(ctx, "address_prefix", "fbank"); err != nil {
			t.Fatalf("SetSetting: %v", err)
		}
		err = VerifyPersistedAddressPrefix(ctx, "home", "", store)
		if err == nil || !strings.Contains(err.Error(), "fbank") || !strings.Contains(err.Error(), "home") {
			t.Fatalf("expected prefix mismatch error mentioning fbank and home, got %v", err)
		}
	})

	t.Run("legacy_db_treasury_addr_mismatch", func(t *testing.T) {
		store, err := OpenStore(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		oldTreasury := makeTestBech32(t, "firma", "old-treasury")
		if err := store.SetSetting(ctx, "treasury_addr", oldTreasury); err != nil {
			t.Fatalf("SetSetting: %v", err)
		}
		err = VerifyPersistedAddressPrefix(ctx, "fbank", "", store)
		if err == nil || !strings.Contains(err.Error(), "treasury_addr") || !strings.Contains(err.Error(), "firma") {
			t.Fatalf("expected treasury_addr mismatch error, got %v", err)
		}
	})

	t.Run("legacy_db_contract_addr_mismatch", func(t *testing.T) {
		store, err := OpenStore(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		oldContract := makeTestBech32(t, "firma", "old-contract")
		if err := store.SetSetting(ctx, "contract_addr", oldContract); err != nil {
			t.Fatalf("SetSetting: %v", err)
		}
		err = VerifyPersistedAddressPrefix(ctx, "home", "", store)
		if err == nil || !strings.Contains(err.Error(), "contract_addr") || !strings.Contains(err.Error(), "firma") {
			t.Fatalf("expected contract_addr mismatch error, got %v", err)
		}
	})

	t.Run("legacy_db_user_wallet_addr_mismatch", func(t *testing.T) {
		store, err := OpenStore(filepath.Join(t.TempDir(), "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		oldUserAddr := makeTestBech32(t, "firma", "old-user")
		err = store.CreateUser(ctx, &User{
			ID:             "u1",
			DisplayName:    "Алексей",
			Role:           "admin",
			Login:          "admin",
			WalletAddr:     oldUserAddr,
			WalletEncKey:   []byte{1},
			WalletEncNonce: []byte{2},
		})
		if err != nil {
			t.Fatalf("CreateUser: %v", err)
		}
		err = VerifyPersistedAddressPrefix(ctx, "fbank", "", store)
		if err == nil || !strings.Contains(err.Error(), "wallet_addr") || !strings.Contains(err.Error(), "firma") {
			t.Fatalf("expected user wallet_addr mismatch error, got %v", err)
		}
	})

	t.Run("bootstrap_treasury_file_mismatch", func(t *testing.T) {
		dir := t.TempDir()
		store, err := OpenStore(filepath.Join(dir, "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		kfPath := filepath.Join(dir, "bootstrap-treasury.json")
		kfBytes, _ := json.Marshal(BootstrapKeyFile{
			Address:    makeTestBech32(t, "firma", "file-treasury"),
			PrivKeyHex: strings.Repeat("a", 64),
		})
		if err := os.WriteFile(kfPath, kfBytes, 0o600); err != nil {
			t.Fatalf("WriteFile: %v", err)
		}
		err = VerifyPersistedAddressPrefix(ctx, "home", kfPath, store)
		if err == nil || !strings.Contains(err.Error(), "bootstrap-treasury.json") || !strings.Contains(err.Error(), "firma") {
			t.Fatalf("expected bootstrap-treasury.json mismatch error, got %v", err)
		}
	})

	t.Run("matching_state_passes", func(t *testing.T) {
		dir := t.TempDir()
		store, err := OpenStore(filepath.Join(dir, "test.db"))
		if err != nil {
			t.Fatalf("OpenStore: %v", err)
		}
		defer func() { _ = store.Close() }()
		_ = store.SetSetting(ctx, "address_prefix", "home")
		_ = store.SetSetting(ctx, "treasury_addr", makeTestBech32(t, "home", "t"))
		_ = store.SetSetting(ctx, "contract_addr", makeTestBech32(t, "home", "c"))
		kfPath := filepath.Join(dir, "bootstrap-treasury.json")
		kfBytes, _ := json.Marshal(BootstrapKeyFile{
			Address:    makeTestBech32(t, "home", "t"),
			PrivKeyHex: strings.Repeat("b", 64),
		})
		_ = os.WriteFile(kfPath, kfBytes, 0o600)
		if err := VerifyPersistedAddressPrefix(ctx, "home", kfPath, store); err != nil {
			t.Fatalf("expected matching state to pass, got %v", err)
		}
	})
}

func TestAPIExposesAddressPrefixAndRejectsWrongPrefix(t *testing.T) {
	srv, _, _ := newTestServer(t, nil)
	h := srv.Handler()

	// /api/v1/health
	rec := doJSONReq(t, h, http.MethodGet, "/api/v1/health", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("health: %d %s", rec.Code, rec.Body.String())
	}
	var health map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &health)
	if health["address_prefix"] != "fbank" {
		t.Fatalf("expected health address_prefix=fbank, got %v", health["address_prefix"])
	}

	// Setup & /api/v1/dashboard
	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":    "Тест",
		"display_name": "Админ",
		"login":        "admin",
		"password":     "password123",
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup: %d %s", recSetup.Code, recSetup.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &setupResp)

	recDash := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", setupResp.Token, nil)
	if recDash.Code != http.StatusOK {
		t.Fatalf("dashboard: %d %s", recDash.Code, recDash.Body.String())
	}
	var dash map[string]any
	_ = json.Unmarshal(recDash.Body.Bytes(), &dash)
	if dash["address_prefix"] != "fbank" {
		t.Fatalf("expected dashboard address_prefix=fbank, got %v", dash["address_prefix"])
	}

	// Reject firma1... transfer when active prefix is fbank
	firmaAddr := makeTestBech32(t, "firma", "wrong-prefix")
	recTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_addr":    firmaAddr,
		"amount_raw": 100,
	})
	if recTx.Code != http.StatusBadRequest || !strings.Contains(recTx.Body.String(), "fbank1...") {
		t.Fatalf("expected 400 mentioning fbank1..., got %d %s", recTx.Code, recTx.Body.String())
	}
}
