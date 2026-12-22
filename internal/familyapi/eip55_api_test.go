package familyapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	appparams "github.com/firmachain/firmachain/app/params"
)

func TestAddressResolveEndpoint_UnauthAndRoleVisibility(t *testing.T) {
	srv, store, _ := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	// Setup admin
	rec := doJSONReq(t, h, "POST", "/api/v1/auth/setup", "", map[string]any{
		"login":        "admin",
		"password":     "AdminPass123!",
		"display_name": "Центробанк",
		"bank_name":    "Тест Банк",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed (%d): %s", rec.Code, rec.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &setupResp); err != nil {
		t.Fatalf("decode setup: %v", err)
	}
	if setupResp.User.WalletAddrHex == "" {
		t.Fatalf("expected non-empty wallet_addr_hex in setup user")
	}
	adminHex := setupResp.User.WalletAddrHex
	adminB32 := setupResp.User.WalletAddr

	// Create parent and child
	rec = doJSONReq(t, h, "POST", "/api/v1/family/members", setupResp.Token, map[string]any{
		"login":        "mom",
		"password":     "MomPass123!",
		"display_name": "Мама",
		"role":         "parent",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create parent failed (%d): %s", rec.Code, rec.Body.String())
	}
	var momResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &momResp)
	if momResp.Member.WalletAddrHex == "" {
		t.Fatalf("expected non-empty wallet_addr_hex for parent")
	}

	// Login as parent
	rec = doJSONReq(t, h, "POST", "/api/v1/auth/login", "", map[string]any{
		"login":    "mom",
		"password": "MomPass123!",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("login parent failed (%d): %s", rec.Code, rec.Body.String())
	}
	var momLogin struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &momLogin)

	// 1. Unauthenticated resolve by 0x... and by Bech32 returns only public correlation fields
	for _, tc := range []struct {
		name   string
		input  string
		format string
	}{
		{"hex", adminHex, "hex"},
		{"bech32", adminB32, "bech32"},
	} {
		rec = doJSONReq(t, h, "GET", "/api/v1/address/resolve?address="+url.QueryEscape(tc.input), "", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("unauth resolve %s failed (%d): %s", tc.name, rec.Code, rec.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		if out["wallet_addr"] != adminB32 || out["wallet_addr_hex"] != adminHex || out["input_format"] != tc.format {
			t.Fatalf("unexpected unauth resolve %s: %+v", tc.name, out)
		}
		for _, forbidden := range []string{"is_family_member", "user_id", "display_name", "role", "iban"} {
			if _, exists := out[forbidden]; exists {
				t.Fatalf("unauth resolve leaked private field %q: %+v", forbidden, out)
			}
		}
	}

	// 2. Reject invalid 0x checksum, uppercase 0X, wrong length, and wrong Bech32 prefix
	badChecksum := "0x" + strings.ToLower(adminHex[2:])
	if badChecksum == adminHex {
		badChecksum = "0x" + strings.ToUpper(adminHex[2:])
	}
	for _, bad := range []string{"", badChecksum, "0X" + adminHex[2:], adminHex[:40], "home1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq0z8f6m"} {
		rec = doJSONReq(t, h, "GET", "/api/v1/address/resolve?address="+url.QueryEscape(bad), "", nil)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for %q, got %d: %s", bad, rec.Code, rec.Body.String())
		}
	}

	// 3. Authenticated admin resolves self and parent -> full family metadata + IBANs
	rec = doJSONReq(t, h, "GET", "/api/v1/address/resolve?address="+url.QueryEscape(momResp.Member.WalletAddrHex), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin resolve parent failed (%d): %s", rec.Code, rec.Body.String())
	}
	var authOut map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &authOut)
	if authOut["is_family_member"] != true || authOut["display_name"] != "Мама" || authOut["iban"] == "" {
		t.Fatalf("unexpected auth resolve: %+v", authOut)
	}

	// 4. Parent visibility respect: when show_cb_accounts_to_parents=false, resolving admin hides CB member details
	if err := store.SetShowCBAccountsToParents(ctx, false); err != nil {
		t.Fatalf("SetShowCBAccountsToParents(false): %v", err)
	}
	rec = doJSONReq(t, h, "GET", "/api/v1/address/resolve?address="+url.QueryEscape(adminHex), momLogin.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("parent resolve admin failed (%d): %s", rec.Code, rec.Body.String())
	}
	var parentHidden map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &parentHidden)
	if parentHidden["is_family_member"] != false {
		t.Fatalf("expected is_family_member=false for hidden CB, got %+v", parentHidden)
	}
	if _, exists := parentHidden["display_name"]; exists {
		t.Fatalf("parent leaked hidden CB display_name: %+v", parentHidden)
	}

	// When show_cb_accounts_to_parents=true, parent sees CB member details
	if err := store.SetShowCBAccountsToParents(ctx, true); err != nil {
		t.Fatalf("SetShowCBAccountsToParents(true): %v", err)
	}
	rec = doJSONReq(t, h, "GET", "/api/v1/address/resolve?address="+url.QueryEscape(adminHex), momLogin.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("parent resolve admin (visible) failed (%d): %s", rec.Code, rec.Body.String())
	}
	var parentVisible map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &parentVisible)
	if parentVisible["is_family_member"] != true || parentVisible["display_name"] != "Центробанк" {
		t.Fatalf("expected visible CB member, got %+v", parentVisible)
	}
}

func TestTransferPayResolveAndLedgerSearchWithEIP55(t *testing.T) {
	srv, store, chain := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	rec := doJSONReq(t, h, "POST", "/api/v1/auth/setup", "", map[string]any{
		"login":        "admin",
		"password":     "AdminPass123!",
		"display_name": "Админ",
		"bank_name":    "Банк",
	})
	var setupResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)

	rec = doJSONReq(t, h, "POST", "/api/v1/family/members", setupResp.Token, map[string]any{
		"login":        "kid",
		"pin":          "1234",
		"display_name": "Ребёнок",
		"role":         "child",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create child failed (%d): %s", rec.Code, rec.Body.String())
	}
	var kidResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &kidResp)
	kidB32 := kidResp.Member.WalletAddr
	kidHex := kidResp.Member.WalletAddrHex
	if kidHex == "" {
		t.Fatalf("expected kid wallet_addr_hex")
	}

	chain.balances[setupResp.User.WalletAddr] = map[string]int64{DefaultRubDenom: 100000}

	// 1. Pay URL build/parse/resolve with 0x... (EIP-55) across all 4 URL forms
	webURL, customURI, perr := BuildPaymentURLWithPrefix("http://127.0.0.1:8080", "fbank", BuildPayURLRequest{
		To:       kidHex,
		Currency: "RUB",
		Amount:   "25.50",
		Memo:     "Обед",
	})
	if perr != nil {
		t.Fatalf("BuildPaymentURLWithPrefix(0x): %v", perr)
	}
	if !strings.Contains(webURL, "to="+kidHex) || !strings.Contains(customURI, "to="+kidHex) {
		t.Fatalf("expected EIP-55 case preserved in URLs: web=%s custom=%s", webURL, customURI)
	}
	for _, form := range []string{
		webURL,
		customURI,
		strings.Replace(webURL, "/pay?", "/#pay?", 1),
		strings.TrimPrefix(webURL, "http://127.0.0.1:8080"),
	} {
		parsed, err := ParsePaymentURLWithPrefix(form, "fbank")
		if err != nil {
			t.Fatalf("ParsePaymentURLWithPrefix(%s): %v", form, err)
		}
		if parsed.RecipientType != "hex" || parsed.To != kidHex {
			t.Fatalf("unexpected parsed %s: %+v", form, parsed)
		}
	}

	// GET /api/v1/pay/resolve returns both recipient_addr and recipient_addr_hex and same IBAN as Bech32
	rec = doJSONReq(t, h, "GET", "/api/v1/pay/resolve?url="+url.QueryEscape(customURI), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("pay/resolve(0x) failed (%d): %s", rec.Code, rec.Body.String())
	}
	var payRes map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &payRes)
	if payRes["recipient_type"] != "hex" || payRes["recipient_addr"] != kidB32 || payRes["recipient_addr_hex"] != kidHex {
		t.Fatalf("unexpected pay/resolve(0x): %+v", payRes)
	}
	wantIBAN, _ := DeriveIBANForPrefix(kidB32, DefaultRubDenom, "fbank")
	if payRes["recipient_iban"] != wantIBAN {
		t.Fatalf("IBAN mismatch: got %v want %s", payRes["recipient_iban"], wantIBAN)
	}

	// Reject bad EIP-55 in pay/resolve
	badHex := "0x" + strings.ToLower(kidHex[2:])
	if badHex == kidHex {
		badHex = "0x" + strings.ToUpper(kidHex[2:])
	}
	rec = doJSONReq(t, h, "GET", "/api/v1/pay/resolve?url="+url.QueryEscape("familybank://pay?v=1&to="+badHex+"&currency=RUB"), setupResp.Token, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on bad EIP-55 pay/resolve, got %d", rec.Code)
	}

	// 2. POST /api/v1/txs/transfer accepts 0x... (EIP-55) and returns to_addr + to_addr_hex
	rec = doJSONReq(t, h, "POST", "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_addr":    kidHex,
		"denom":      DefaultRubDenom,
		"amount_raw": 1500,
		"comment":    "На мороженое",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("transfer(0x) failed (%d): %s", rec.Code, rec.Body.String())
	}
	var txRes map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &txRes)
	if txRes["to_addr"] != kidB32 || txRes["to_addr_hex"] != kidHex {
		t.Fatalf("unexpected transfer(0x) response: %+v", txRes)
	}

	// Reject bad EIP-55 in transfer
	rec = doJSONReq(t, h, "POST", "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_addr":    badHex,
		"denom":      DefaultRubDenom,
		"amount_raw": 100,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on bad EIP-55 transfer, got %d", rec.Code)
	}

	// 3. Ledger search by 0x substring (case-insensitive) and addr=0x...
	if err := store.InsertLedgerEntries(ctx, []TxLedgerEntry{{
		TxHash:        "AABBCC112233",
		MsgIndex:      0,
		EventIndex:    0,
		Height:        42,
		BlockHash:     "BLOCK42",
		BlockTimeUTC:  time.Now().UTC().Unix(),
		OpKind:        "transfer",
		SenderAddr:    setupResp.User.WalletAddr,
		RecipientAddr: kidB32,
		Denom:         DefaultRubDenom,
		AmountRaw:     "1500",
		OnchainMemo:   "На мороженое",
	}}, 42, "BLOCK42"); err != nil {
		t.Fatalf("InsertLedgerEntries: %v", err)
	}

	// Case-insensitive substring search on 0x
	subQ := strings.ToLower(kidHex[2:12])
	rec = doJSONReq(t, h, "GET", "/api/v1/txs?q="+url.QueryEscape(subQ), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("txs?q= failed (%d): %s", rec.Code, rec.Body.String())
	}
	var listRes struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listRes)
	if len(listRes.Transactions) != 1 {
		t.Fatalf("expected 1 tx for q=%s, got %d", subQ, len(listRes.Transactions))
	}
	if listRes.Transactions[0].RecipientAddrHex != kidHex || listRes.Transactions[0].SenderAddrHex != setupResp.User.WalletAddrHex {
		t.Fatalf("missing *_hex on TxLedgerEntry: %+v", listRes.Transactions[0])
	}

	// Filter by addr=0x...
	rec = doJSONReq(t, h, "GET", "/api/v1/txs?addr="+url.QueryEscape(kidHex), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("txs?addr=0x failed (%d): %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &listRes)
	if len(listRes.Transactions) != 1 {
		t.Fatalf("expected 1 tx for addr=0x, got %d", len(listRes.Transactions))
	}

	// IBAN resolve includes wallet_addr_hex
	rec = doJSONReq(t, h, "GET", "/api/v1/iban/resolve?iban="+url.QueryEscape(wantIBAN), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("iban/resolve failed (%d): %s", rec.Code, rec.Body.String())
	}
	var ibanRes ResolvedIBAN
	_ = json.Unmarshal(rec.Body.Bytes(), &ibanRes)
	if ibanRes.WalletAddrHex != kidHex || appparams.TryBech32ToEIP55(ibanRes.WalletAddr) != kidHex {
		t.Fatalf("unexpected ibanRes.WalletAddrHex: %+v", ibanRes)
	}
}
