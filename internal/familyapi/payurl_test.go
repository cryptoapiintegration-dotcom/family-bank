package familyapi

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

func TestParsePaymentURLAllFormsAndValidation(t *testing.T) {
	InitBech32Config()
	_, addr, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet: %v", err)
	}
	ibanRub, err := DeriveFamilyIBAN(addr, "RUB")
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN RUB: %v", err)
	}
	ibanBonus, err := DeriveFamilyIBAN(addr, "BONUS")
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN BONUS: %v", err)
	}

	forms := []struct {
		name string
		raw  string
	}{
		{"https_web", "https://bank.home.local/pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"http_lan", "http://192.168.1.50:8080/pay?v=1&to=" + addr + "&currency=urub&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"spa_hash_full", "http://192.168.1.50:8080/#pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"spa_hash_slash", "#/pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"relative", "/pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"custom_uri", "familybank://pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
		{"custom_uri_triple_slash", "familybank:///pay?v=1&to=" + addr + "&currency=RUB&amount=250.50&memo=" + url.QueryEscape("За продукты")},
	}

	for _, tc := range forms {
		t.Run(tc.name, func(t *testing.T) {
			p, perr := ParsePaymentURL(tc.raw)
			if perr != nil {
				t.Fatalf("expected valid URL, got error: %v", perr)
			}
			if p.Version != "1" || p.To != addr || p.RecipientType != "bech32" {
				t.Fatalf("unexpected recipient: %+v", p)
			}
			if p.Currency.Code != "RUB" || p.Currency.Denom != "urub" {
				t.Fatalf("unexpected currency: %+v", p.Currency)
			}
			if !p.HasAmount || p.AmountRaw != 25050 || p.Amount != "250.50" {
				t.Fatalf("unexpected amount: has=%v raw=%d str=%q", p.HasAmount, p.AmountRaw, p.Amount)
			}
			if p.Memo != "За продукты" {
				t.Fatalf("unexpected memo: %q", p.Memo)
			}
		})
	}

	// Open amount + IBAN auto-currency (RUB from RUB0, BONUS from BONU)
	t.Run("iban_open_amount_and_currency_infer", func(t *testing.T) {
		p, perr := ParsePaymentURL("/pay?v=1&to=" + url.QueryEscape(FormatIBANGroups(ibanRub)))
		if perr != nil {
			t.Fatalf("unexpected err: %v", perr)
		}
		if p.RecipientType != "iban" || p.To != ibanRub || p.Currency.Code != "RUB" || p.HasAmount {
			t.Fatalf("unexpected parsed IBAN: %+v", p)
		}

		pBonus, perr := ParsePaymentURL("familybank://pay?to=" + ibanBonus + "&amount=15&memo=" + url.QueryEscape("Уборка"))
		if perr != nil {
			t.Fatalf("unexpected err for BONUS IBAN: %v", perr)
		}
		if pBonus.Currency.Code != "BONUS" || pBonus.Currency.Denom != "ubonus" || pBonus.AmountRaw != 15 {
			t.Fatalf("unexpected BONUS parsed: %+v", pBonus)
		}
	})

	// USD & EUR currencies
	t.Run("usd_eur_currencies", func(t *testing.T) {
		for _, pair := range [][2]string{{"USD", "uusd"}, {"EUR", "ueur"}} {
			p, perr := ParsePaymentURL("/pay?v=1&to=" + addr + "&currency=" + pair[0] + "&amount=12.5")
			if perr != nil {
				t.Fatalf("currency %s failed: %v", pair[0], perr)
			}
			if p.Currency.Denom != pair[1] || p.AmountRaw != 1250 {
				t.Fatalf("unexpected %s: %+v", pair[0], p)
			}
		}
	})

	// Error cases
	badAddrChecksum := addr[:len(addr)-1]
	if addr[len(addr)-1] == 'q' {
		badAddrChecksum += "p"
	} else {
		badAddrChecksum += "q"
	}
	badIBAN := ibanRub[:len(ibanRub)-1]
	if ibanRub[len(ibanRub)-1] == '0' {
		badIBAN += "1"
	} else {
		badIBAN += "0"
	}

	errCases := []struct {
		name string
		raw  string
		code string
	}{
		{"empty", "", "empty_url"},
		{"invalid_path", "http://192.168.1.50:8080/dashboard?to=" + addr, "invalid_path"},
		{"unsupported_version", "/pay?v=2&to=" + addr, "unsupported_version"},
		{"missing_recipient", "/pay?v=1&currency=RUB&amount=10", "missing_recipient"},
		{"bad_bech32_checksum", "/pay?v=1&to=" + badAddrChecksum, "invalid_recipient"},
		{"uppercase_bech32", "/pay?v=1&to=" + strings.ToUpper(addr), "invalid_recipient"},
		{"bad_iban_mod97", "/pay?v=1&to=" + badIBAN, "invalid_recipient"},
		{"forbidden_ufct", "/pay?v=1&to=" + addr + "&currency=ufct&amount=10", "invalid_currency"},
		{"forbidden_fct", "/pay?v=1&to=" + addr + "&currency=FCT&amount=10", "invalid_currency"},
		{"currency_mismatch_iban", "/pay?v=1&to=" + ibanRub + "&currency=USD&amount=10", "currency_mismatch"},
		{"too_many_decimals_rub", "/pay?v=1&to=" + addr + "&currency=RUB&amount=10.123", "invalid_amount_precision"},
		{"fractional_bonus", "/pay?v=1&to=" + addr + "&currency=BONUS&amount=10.5", "invalid_amount_precision"},
		{"zero_amount", "/pay?v=1&to=" + addr + "&currency=RUB&amount=0", "invalid_amount"},
		{"negative_amount", "/pay?v=1&to=" + addr + "&currency=RUB&amount=-5", "invalid_amount"},
		{"exponent_amount", "/pay?v=1&to=" + addr + "&currency=RUB&amount=1e2", "invalid_amount"},
		{"duplicate_to", "/pay?v=1&to=" + addr + "&to=" + addr, "duplicate_param"},
		{"duplicate_amount", "/pay?v=1&to=" + addr + "&amount=10&amount=20", "duplicate_param"},
		{"duplicate_currency", "/pay?v=1&to=" + addr + "&currency=RUB&currency=USD", "duplicate_param"},
		{"duplicate_version", "/pay?v=1&v=1&to=" + addr, "duplicate_param"},
		{"memo_control_char", "/pay?v=1&to=" + addr + "&memo=hello%0Aworld", "invalid_memo"},
		{"memo_too_long_runes", "/pay?v=1&to=" + addr + "&memo=" + strings.Repeat("a", 141), "invalid_memo"},
		{"memo_too_long_bytes", "/pay?v=1&to=" + addr + "&memo=" + url.QueryEscape(strings.Repeat("Я", 129)), "invalid_memo"},
	}

	for _, tc := range errCases {
		t.Run("err_"+tc.name, func(t *testing.T) {
			_, perr := ParsePaymentURL(tc.raw)
			if perr == nil {
				t.Fatalf("expected error %q for %q, got nil", tc.code, tc.raw)
			}
			if perr.Code != tc.code {
				t.Fatalf("expected error code %q, got %q (%s)", tc.code, perr.Code, perr.Message)
			}
		})
	}
}

func TestBuildPaymentURLRoundTrip(t *testing.T) {
	InitBech32Config()
	_, addr, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet: %v", err)
	}
	webURL, customURI, perr := BuildPaymentURL("http://192.168.1.50:8080", BuildPayURLRequest{
		To:       addr,
		Currency: "EUR",
		Amount:   "42.75",
		Memo:     "Обед",
	})
	if perr != nil {
		t.Fatalf("BuildPaymentURL: %v", perr)
	}
	if !strings.HasPrefix(webURL, "http://192.168.1.50:8080/pay?") || !strings.HasPrefix(customURI, "familybank://pay?") {
		t.Fatalf("unexpected built urls: web=%q custom=%q", webURL, customURI)
	}
	p1, err1 := ParsePaymentURL(webURL)
	p2, err2 := ParsePaymentURL(customURI)
	if err1 != nil || err2 != nil {
		t.Fatalf("roundtrip parse failed: %v / %v", err1, err2)
	}
	if p1.AmountRaw != 4275 || p2.AmountRaw != 4275 || p1.Memo != "Обед" || p2.Currency.Code != "EUR" {
		t.Fatalf("roundtrip mismatch: %+v vs %+v", p1, p2)
	}
}

func TestPayResolveAndMulticurrencyTransfer(t *testing.T) {
	srv, _, chain := newTestServer(t, nil)
	h := srv.Handler()

	// Setup admin
	rec := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":    "Тест",
		"display_name": "Админ",
		"login":        "admin",
		"password":     "password123",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)

	// Create second member (parent)
	rec = doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", setupResp.Token, map[string]any{
		"display_name": "Мама",
		"relation":     "Мама",
		"role":         "parent",
		"login":        "mama",
		"password":     "password123",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create member failed: %d %s", rec.Code, rec.Body.String())
	}
	var memResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &memResp)

	// Fund admin balances in multiple currencies
	chain.balances[setupResp.User.WalletAddr] = map[string]int64{
		"urub":   50000,
		"uusd":   10000,
		"ubonus": 25,
		"ufct":   1000,
	}

	// 1. Resolve member by IBAN (RUB)
	mamaRubIBAN, err := DeriveFamilyIBAN(memResp.Member.WalletAddr, "RUB")
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN: %v", err)
	}
	payURL := "http://127.0.0.1:8080/pay?v=1&to=" + mamaRubIBAN + "&amount=125.50&memo=" + url.QueryEscape("За хлеб")
	rec = doJSONReq(t, h, http.MethodGet, "/api/v1/pay/resolve?url="+url.QueryEscape(payURL), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve IBAN failed: %d %s", rec.Code, rec.Body.String())
	}
	var resolved map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &resolved)
	if resolved["is_external"] != false || resolved["is_self"] != false {
		t.Fatalf("unexpected flags: %+v", resolved)
	}
	if resolved["recipient_addr"] != memResp.Member.WalletAddr {
		t.Fatalf("expected recipient_addr %s, got %v", memResp.Member.WalletAddr, resolved["recipient_addr"])
	}
	if int64(resolved["amount_raw"].(float64)) != 12550 || int64(resolved["sender_balance_raw"].(float64)) != 50000 {
		t.Fatalf("unexpected amounts: %+v", resolved)
	}

	// 2. Resolve self -> is_self: true
	selfURL := "/pay?v=1&to=" + setupResp.User.WalletAddr + "&currency=RUB&amount=10"
	rec = doJSONReq(t, h, http.MethodGet, "/api/v1/pay/resolve?url="+url.QueryEscape(selfURL), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve self failed: %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resolved)
	if resolved["is_self"] != true {
		t.Fatalf("expected is_self=true, got %+v", resolved)
	}

	// 3. Resolve external firma1... -> is_external: true
	_, extAddr, _ := GenerateWallet()
	extURL := "familybank://pay?v=1&to=" + extAddr + "&currency=USD&amount=15.00"
	rec = doJSONReq(t, h, http.MethodGet, "/api/v1/pay/resolve?url="+url.QueryEscape(extURL), setupResp.Token, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("resolve external failed: %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resolved)
	if resolved["is_external"] != true || resolved["is_self"] != false {
		t.Fatalf("expected is_external=true, got %+v", resolved)
	}

	// 4. Resolve invalid URL -> 400
	rec = doJSONReq(t, h, http.MethodGet, "/api/v1/pay/resolve?url="+url.QueryEscape("/pay?v=9&to="+extAddr), setupResp.Token, nil)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bad version, got %d", rec.Code)
	}

	// 5. Multicurrency transfer via to_iban (USD)
	mamaUsdIBAN, _ := DeriveFamilyIBAN(memResp.Member.WalletAddr, "USD")
	rec = doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":    mamaUsdIBAN,
		"currency":   "USD",
		"amount_raw": 2500,
		"comment":    "Доллары на поездку",
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("USD IBAN transfer failed: %d %s", rec.Code, rec.Body.String())
	}
	var txResp map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &txResp)
	if txResp["denom"] != "uusd" || int64(txResp["amount_raw"].(float64)) != 2500 {
		t.Fatalf("unexpected txResp: %+v", txResp)
	}

	// 6. Reject ufct transfer
	rec = doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_addr":    memResp.Member.WalletAddr,
		"denom":      "ufct",
		"amount_raw": 100,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for ufct transfer, got %d", rec.Code)
	}

	// 7. Reject currency_mismatch with IBAN
	rec = doJSONReq(t, h, http.MethodPost, "/api/v1/txs/transfer", setupResp.Token, map[string]any{
		"to_iban":    mamaRubIBAN,
		"currency":   "USD",
		"amount_raw": 100,
	})
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for currency_mismatch, got %d", rec.Code)
	}

	// 8. Indexer classifies uusd/ueur/urub/ubonus and skips ufct
	events := []TxEvent{
		{
			Type: "transfer",
			Attributes: map[string]string{
				"sender":    setupResp.User.WalletAddr,
				"recipient": memResp.Member.WalletAddr,
				"amount":    "100ufct,2500uusd,500ueur",
			},
		},
	}
	entries := classifyEvents("HASH1", 12, "BH", 1700000000, "Мультивалюта", events)
	if len(entries) != 2 {
		t.Fatalf("expected 2 indexed entries (uusd, ueur), got %d: %+v", len(entries), entries)
	}
	if entries[0].Denom != "uusd" || entries[1].Denom != "ueur" {
		t.Fatalf("unexpected indexed denoms: %+v", entries)
	}
}
