package familyapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"

	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
)

func TestCurrencyTagFromDenom(t *testing.T) {
	cases := map[string]string{
		"urub":       "RUB0",
		"uusd":       "USD0",
		"ueur":       "EUR0",
		"ubonus":     "BONU",
		"  URUB  ":   "RUB0",
		"usdt":       "SDT0",
		"rub":        "RUB0",
		"u_a-b":      "AB00",
		"   ":        "ACC0",
		"123":        "C123",
		"ugbp_test":  "GBPT",
	}
	for denom, want := range cases {
		if got := CurrencyTagFromDenom(denom); got != want {
			t.Errorf("CurrencyTagFromDenom(%q) = %q, want %q", denom, got, want)
		}
	}
}

func TestDeriveFormatNormalizeValidateIBAN(t *testing.T) {
	InitBech32Config()
	_, addr1, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet: %v", err)
	}
	_, addr2, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet: %v", err)
	}

	iban1, err := DeriveIBAN(addr1, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveIBAN: %v", err)
	}
	if len(iban1) != 24 {
		t.Fatalf("expected length 24, got %d (%q)", len(iban1), iban1)
	}
	if !strings.HasPrefix(iban1, "FB") || iban1[4:8] != "FMBK" || iban1[8:12] != "RUB0" {
		t.Fatalf("unexpected IBAN structure: %q", iban1)
	}

	// Deterministic for same (wallet_addr, denom) regardless of whitespace/case.
	iban1Again, err := DeriveIBAN("  "+strings.ToUpper(addr1)+"  ", "  URUB ")
	if err != nil {
		t.Fatalf("DeriveIBAN repeat: %v", err)
	}
	if iban1 != iban1Again {
		t.Fatalf("IBAN not deterministic: %q vs %q", iban1, iban1Again)
	}

	// Distinct for different denom or different wallet.
	ibanBonus, err := DeriveIBAN(addr1, DefaultBonusDenom)
	if err != nil {
		t.Fatalf("DeriveIBAN ubonus: %v", err)
	}
	if ibanBonus == iban1 || ibanBonus[8:12] != "BONU" {
		t.Fatalf("unexpected ubonus IBAN: %q", ibanBonus)
	}
	iban2, err := DeriveIBAN(addr2, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveIBAN addr2: %v", err)
	}
	if iban2 == iban1 {
		t.Fatalf("expected distinct IBAN for different wallets")
	}

	// Format into 6 groups of 4 chars.
	formatted := FormatIBAN(iban1)
	parts := strings.Split(formatted, " ")
	if len(parts) != 6 || len(formatted) != 29 {
		t.Fatalf("unexpected FormatIBAN(%q) = %q", iban1, formatted)
	}
	for _, p := range parts {
		if len(p) != 4 {
			t.Fatalf("group %q in %q is not 4 chars", p, formatted)
		}
	}

	// Normalization of lowercase, spaces, hyphens.
	messy := " " + strings.ToLower(strings.Join(parts, "-")) + "\t\n"
	if got := NormalizeIBAN(messy); got != iban1 {
		t.Fatalf("NormalizeIBAN(%q) = %q, want %q", messy, got, iban1)
	}
	if norm, err := ValidateIBAN(messy); err != nil || norm != iban1 {
		t.Fatalf("ValidateIBAN(%q) = (%q, %v), want (%q, nil)", messy, norm, err, iban1)
	}

	// ISO 13616 mod-97 == 1.
	rem, err := ibanMod97(iban1[4:] + iban1[:4])
	if err != nil || rem != 1 {
		t.Fatalf("ibanMod97(%q) = (%d, %v), want (1, nil)", iban1, rem, err)
	}

	// Single-character mutation detection across all 24 positions.
	for i := 0; i < len(iban1); i++ {
		mut := []byte(iban1)
		if mut[i] >= '0' && mut[i] <= '9' {
			mut[i] = '0' + ((mut[i]-'0'+1)%10)
		} else {
			mut[i] = 'A' + ((mut[i]-'A'+1)%26)
		}
		if _, err := ValidateIBAN(string(mut)); err == nil {
			t.Fatalf("single-char mutation at pos %d (%q) unexpectedly passed validation", i, string(mut))
		}
	}

	// Adjacent transposition detection for all adjacent differing characters in the account number.
	for i := 12; i < len(iban1)-1; i++ {
		if iban1[i] == iban1[i+1] {
			continue
		}
		mut := []byte(iban1)
		mut[i], mut[i+1] = mut[i+1], mut[i]
		_, err := ValidateIBAN(string(mut))
		if !errors.Is(err, ErrIBANChecksum) {
			t.Fatalf("adjacent transposition at %d (%q): expected ErrIBANChecksum, got %v", i, string(mut), err)
		}
	}

	// Distinguish format error vs checksum error.
	if _, err := ValidateIBAN("FB12FMBKRUB0123"); !errors.Is(err, ErrIBANFormat) {
		t.Fatalf("short IBAN: expected ErrIBANFormat, got %v", err)
	}
	if _, err := ValidateIBAN("DE8937040044053201300000"); !errors.Is(err, ErrIBANFormat) {
		t.Fatalf("non-FB IBAN: expected ErrIBANFormat, got %v", err)
	}
	badDigit := []byte(iban1)
	badDigit[23] = '0' + ((badDigit[23]-'0'+1)%10)
	if _, err := ValidateIBAN(string(badDigit)); !errors.Is(err, ErrIBANChecksum) {
		t.Fatalf("corrupted checksum: expected ErrIBANChecksum, got %v", err)
	}
}

func TestIBANResolveAndTransferAPI(t *testing.T) {
	srv, _, chain := newTestServer(t, nil)
	h := srv.Handler()
	chain.tokenDenoms = []string{DefaultRubDenom, DefaultBonusDenom, "uusd"}

	// Setup admin ("Алексей") and parent ("Мария").
	setupRec := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":         "Семья IBAN",
		"display_name":      "Алексей",
		"login":             "admin",
		"password":          "secret123",
		"initial_mint_urub": 0,
	})
	if setupRec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", setupRec.Code, setupRec.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	_ = json.Unmarshal(setupRec.Body.Bytes(), &setupResp)

	mariaRec := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", setupResp.Token, map[string]any{
		"display_name": "Мария",
		"relation":     "Мама",
		"role":         "parent",
		"login":        "maria",
		"password":     "secret123",
	})
	if mariaRec.Code != http.StatusCreated {
		t.Fatalf("create maria failed: %d %s", mariaRec.Code, mariaRec.Body.String())
	}
	var mariaResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(mariaRec.Body.Bytes(), &mariaResp)

	// 1. Verify dashboard & members expose iban, iban_formatted, and ibans map.
	memRec := doJSONReq(t, h, http.MethodGet, "/api/v1/family/members", setupResp.Token, nil)
	if memRec.Code != http.StatusOK {
		t.Fatalf("list members failed: %d %s", memRec.Code, memRec.Body.String())
	}
	var memResp struct {
		Members []MemberWithBalances `json:"members"`
	}
	if err := json.Unmarshal(memRec.Body.Bytes(), &memResp); err != nil {
		t.Fatalf("unmarshal members: %v", err)
	}
	var mariaIBANRub, mariaIBANUsd, adminIBANRub string
	for _, m := range memResp.Members {
		if m.ID == mariaResp.Member.ID {
			mariaIBANRub = m.IBAN
			mariaIBANUsd = m.IBANs["uusd"]
			if m.IBANFormatted != FormatIBAN(m.IBAN) {
				t.Fatalf("maria iban_formatted mismatch: %q vs %q", m.IBANFormatted, FormatIBAN(m.IBAN))
			}
			if m.IBANs[DefaultRubDenom] != m.IBAN || m.IBANs[DefaultBonusDenom] == "" || mariaIBANUsd == "" {
				t.Fatalf("unexpected maria ibans map: %+v", m.IBANs)
			}
		}
		if m.ID == setupResp.User.ID {
			adminIBANRub = m.IBAN
		}
	}
	if mariaIBANRub == "" || adminIBANRub == "" {
		t.Fatalf("missing IBANs in members response")
	}

	// 2. GET /api/v1/iban/resolve — 200 OK (with spaces & lowercase).
	resRec := doJSONReq(t, h, http.MethodGet, "/api/v1/iban/resolve?iban="+url.QueryEscape(strings.ToLower(FormatIBAN(mariaIBANUsd))), setupResp.Token, nil)
	if resRec.Code != http.StatusOK {
		t.Fatalf("resolve valid IBAN: got %d %s", resRec.Code, resRec.Body.String())
	}
	var resolved ResolvedIBAN
	_ = json.Unmarshal(resRec.Body.Bytes(), &resolved)
	if resolved.UserID != mariaResp.Member.ID || resolved.Denom != "uusd" || resolved.CurrencyTag != "USD0" || resolved.IBAN != mariaIBANUsd {
		t.Fatalf("unexpected resolve response: %+v", resolved)
	}

	// 3. GET /api/v1/iban/resolve — 400 bad checksum.
	badIBAN := []byte(mariaIBANRub)
	badIBAN[23] = '0' + ((badIBAN[23]-'0'+1)%10)
	badRec := doJSONReq(t, h, http.MethodGet, "/api/v1/iban/resolve?iban="+url.QueryEscape(string(badIBAN)), setupResp.Token, nil)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("resolve bad checksum: expected 400, got %d %s", badRec.Code, badRec.Body.String())
	}

	// 4. GET /api/v1/iban/resolve — 404 valid mod-97 IBAN for unknown wallet.
	_, unknownAddr, _ := GenerateWallet()
	unknownIBAN, err := DeriveIBAN(unknownAddr, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveIBAN unknown: %v", err)
	}
	nfRec := doJSONReq(t, h, http.MethodGet, "/api/v1/iban/resolve?iban="+url.QueryEscape(unknownIBAN), setupResp.Token, nil)
	if nfRec.Code != http.StatusNotFound {
		t.Fatalf("resolve unknown IBAN: expected 404, got %d %s", nfRec.Code, nfRec.Body.String())
	}

	// 5. POST /api/v1/txs/transfer — 200 OK via to_iban (uusd).
	okTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":    FormatIBAN(mariaIBANUsd),
		"amount_raw": 2500,
		"comment":    "Перевод в USD по IBAN",
	})
	if okTx.Code != http.StatusOK {
		t.Fatalf("transfer by IBAN: expected 200, got %d %s", okTx.Code, okTx.Body.String())
	}
	if len(chain.lastBroadcastMsgs) != 1 {
		t.Fatalf("expected 1 broadcast msg, got %d", len(chain.lastBroadcastMsgs))
	}
	sendMsg, ok := chain.lastBroadcastMsgs[0].(*banktypes.MsgSend)
	if !ok {
		t.Fatalf("expected MsgSend, got %T", chain.lastBroadcastMsgs[0])
	}
	if sendMsg.ToAddress != mariaResp.Member.WalletAddr || sendMsg.Amount.String() != "2500uusd" {
		t.Fatalf("unexpected MsgSend: to=%s amount=%s", sendMsg.ToAddress, sendMsg.Amount.String())
	}

	// 6. POST /api/v1/txs/transfer — 400 bad checksum.
	badTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":     string(badIBAN),
		"amount_urub": 1000,
	})
	if badTx.Code != http.StatusBadRequest {
		t.Fatalf("transfer bad checksum: expected 400, got %d %s", badTx.Code, badTx.Body.String())
	}

	// 7. POST /api/v1/txs/transfer — 400 currency mismatch.
	mismatchTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":    mariaIBANUsd,
		"denom":      DefaultRubDenom,
		"amount_raw": 1000,
	})
	if mismatchTx.Code != http.StatusBadRequest {
		t.Fatalf("transfer currency mismatch: expected 400, got %d %s", mismatchTx.Code, mismatchTx.Body.String())
	}

	// 8. POST /api/v1/txs/transfer — 400 self-transfer.
	selfTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":     adminIBANRub,
		"amount_urub": 1000,
	})
	if selfTx.Code != http.StatusBadRequest {
		t.Fatalf("transfer self: expected 400, got %d %s", selfTx.Code, selfTx.Body.String())
	}

	// 9. POST /api/v1/txs/transfer — 404 unknown IBAN.
	unknownTx := doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":     unknownIBAN,
		"amount_urub": 1000,
	})
	if unknownTx.Code != http.StatusNotFound {
		t.Fatalf("transfer unknown IBAN: expected 404, got %d %s", unknownTx.Code, unknownTx.Body.String())
	}
}
