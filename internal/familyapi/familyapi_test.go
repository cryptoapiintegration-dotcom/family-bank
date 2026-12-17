package familyapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
)

type mockBroadcastRecord struct {
	Memo string
	Msgs []sdk.Msg
}

type mockChainClient struct {
	height            int64
	balances          map[string]map[string]int64
	balancesErr       error
	supply            map[string]int64
	supplyErrDenom    string
	tokens            map[string]TokenInfo
	tokenDenoms       []string
	broadcastCount    int
	lastMemo          string
	lastMsgs          []sdk.Msg
	lastBroadcastMsgs []sdk.Msg
	broadcasts        []mockBroadcastRecord
	smartQueryFn      func(queryObj any, out any) error
}

func newMockChain() *mockChainClient {
	return &mockChainClient{
		height:      10,
		balances:    make(map[string]map[string]int64),
		supply:      map[string]int64{DefaultRubDenom: 1000000},
		tokenDenoms: []string{DefaultRubDenom, DefaultBonusDenom},
	}
}

func (m *mockChainClient) Status(ctx context.Context) (*NodeStatus, error) {
	return &NodeStatus{
		ChainID:           "family-bank-test",
		LatestBlockHeight: m.height,
		LatestBlockHash:   "ABCD",
		LatestBlockTime:   time.Now().UTC(),
	}, nil
}

func (m *mockChainClient) Balances(ctx context.Context, addr string) (map[string]int64, error) {
	if m.balancesErr != nil {
		return nil, m.balancesErr
	}
	if b, ok := m.balances[addr]; ok {
		return b, nil
	}
	return map[string]int64{}, nil
}

func (m *mockChainClient) TotalSupply(ctx context.Context, denom string) (int64, error) {
	if m.supplyErrDenom != "" && m.supplyErrDenom == denom {
		return 0, errors.New("supply rpc error for " + denom)
	}
	return m.supply[denom], nil
}

func (m *mockChainClient) TokenExists(ctx context.Context, tokenID string) (bool, error) {
	if m.tokens != nil {
		_, ok := m.tokens[tokenID]
		return ok, nil
	}
	return true, nil
}

func (m *mockChainClient) ListTokens(ctx context.Context) ([]TokenInfo, error) {
	if m.tokens == nil {
		return []TokenInfo{
			{TokenID: DefaultRubDenom, Name: "Family Ruble", Symbol: "RUB", Decimal: 2, Mintable: true, Burnable: true, TotalSupply: m.supply[DefaultRubDenom]},
		}, nil
	}
	out := make([]TokenInfo, 0, len(m.tokens))
	for _, t := range m.tokens {
		t.TotalSupply = m.supply[t.TokenID]
		out = append(out, t)
	}
	return out, nil
}

func (m *mockChainClient) ListTokenDenoms(ctx context.Context) ([]string, error) {
	return append([]string(nil), m.tokenDenoms...), nil
}

func (m *mockChainClient) BroadcastMsgs(ctx context.Context, priv *secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error) {
	return m.BroadcastMultiSignerMsgs(ctx, []*secp256k1.PrivKey{priv}, memo, msgs...)
}

func (m *mockChainClient) BroadcastMultiSignerMsgs(ctx context.Context, signers []*secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error) {
	m.broadcastCount++
	m.height++
	m.lastMemo = memo
	m.lastMsgs = msgs
	m.lastBroadcastMsgs = append([]sdk.Msg(nil), msgs...)
	m.broadcasts = append(m.broadcasts, mockBroadcastRecord{Memo: memo, Msgs: msgs})
	return &TxResult{
		TxHash: "TXHASH" + string(rune('A'+m.broadcastCount)),
		Height: m.height,
		Code:   0,
		Time:   time.Now().UTC(),
	}, nil
}

func (m *mockChainClient) SmartQuery(ctx context.Context, contractAddr string, queryObj any, out any) error {
	if m.smartQueryFn != nil {
		return m.smartQueryFn(queryObj, out)
	}
	return nil
}

func (m *mockChainClient) GetBlock(ctx context.Context, height int64) (*BlockData, error) {
	return &BlockData{Height: height, BlockHash: "H", BlockTime: time.Now().UTC()}, nil
}

func (m *mockChainClient) GetBlockResults(ctx context.Context, height int64) (*BlockResults, error) {
	return &BlockResults{Height: height}, nil
}

func (m *mockChainClient) EnsureFreshClock(ctx context.Context, contractAddr string, signer *secp256k1.PrivKey) error {
	return nil
}

func newTestServer(t *testing.T, cfgMut func(*Config)) (*Server, *Store, *mockChainClient) {
	t.Helper()
	InitBech32Config()
	dir := t.TempDir()
	store, err := OpenStore(dir + "/test.db")
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	t.Cleanup(func() { _ = store.Close() })

	masterKey, err := LoadOrGenerateMasterKey("", dir)
	if err != nil {
		t.Fatalf("LoadOrGenerateMasterKey: %v", err)
	}
	treasuryPriv, treasuryAddr, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet: %v", err)
	}
	cfg := Config{
		DataDir:        dir,
		DBPath:         dir + "/test.db",
		ChainID:        "family-bank-test",
		FamilyTimezone: "Europe/Moscow",
		SessionTTL:     24 * time.Hour,
	}
	if cfgMut != nil {
		cfgMut(&cfg)
	}
	chain := newMockChain()
	indexer := NewIndexer(store, chain)
	boot := &BootstrapState{
		TreasuryPriv: treasuryPriv,
		TreasuryAddr: treasuryAddr,
		ContractAddr: "firma1contracttestaddress",
	}
	srv := NewServer(cfg, store, chain, indexer, boot, masterKey)
	return srv, store, chain
}

func doJSONReq(t *testing.T, h http.Handler, method, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestCryptoEncryptDecryptAndWalletPrefix(t *testing.T) {
	dir := t.TempDir()
	mk, err := LoadOrGenerateMasterKey("", dir)
	if err != nil {
		t.Fatalf("master key: %v", err)
	}
	priv, addr, err := GenerateWallet()
	if err != nil {
		t.Fatalf("gen wallet: %v", err)
	}
	if !strings.HasPrefix(addr, "firma1") {
		t.Fatalf("expected firma1 prefix, got %s", addr)
	}
	ct, nonce, err := EncryptKey(mk, priv.Key)
	if err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	plain, err := DecryptKey(mk, ct, nonce)
	if err != nil {
		t.Fatalf("decrypt: %v", err)
	}
	if !bytes.Equal(plain, priv.Key) {
		t.Fatalf("decrypted key mismatch")
	}
}

func TestAuthSetupInvitesPinLockoutAndRoleGuards(t *testing.T) {
	srv, _, _ := newTestServer(t, nil)
	h := srv.Handler()

	rec := doJSONReq(t, h, http.MethodGet, "/api/v1/auth/status", "", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status code=%d", rec.Code)
	}
	var st map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &st)
	if st["initialized"] != false || st["google_enabled"] != false {
		t.Fatalf("unexpected initial auth status: %v", st)
	}

	recG := doJSONReq(t, h, http.MethodGet, "/api/v1/auth/google/start", "", nil)
	if recG.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when google disabled, got %d", recG.Code)
	}

	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":         "Банк Ивановых",
		"display_name":      "Алексей",
		"login":             "alex",
		"password":          "secret123",
		"initial_mint_urub": 500000,
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup failed %d: %s", recSetup.Code, recSetup.Body.String())
	}
	var setupResp struct {
		User  User   `json:"user"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &setupResp)
	if setupResp.User.Role != "admin" || !strings.HasPrefix(setupResp.User.WalletAddr, "firma1") {
		t.Fatalf("unexpected admin user: %+v", setupResp.User)
	}
	adminTok := setupResp.Token

	recSetup2 := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"display_name": "Hacker",
		"login":        "hacker",
		"password":     "secret123",
	})
	if recSetup2.Code != http.StatusConflict {
		t.Fatalf("expected 409 on second setup, got %d", recSetup2.Code)
	}

	recInv := doJSONReq(t, h, http.MethodPost, "/api/v1/family/invites", adminTok, map[string]any{
		"role": "child",
	})
	if recInv.Code != http.StatusCreated {
		t.Fatalf("create invite failed %d: %s", recInv.Code, recInv.Body.String())
	}
	var invResp struct {
		Invite Invite `json:"invite"`
	}
	_ = json.Unmarshal(recInv.Body.Bytes(), &invResp)

	recChildReg := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/invite-register", "", map[string]any{
		"code":         invResp.Invite.Code,
		"display_name": "Дима",
		"relation":     "Сын",
		"pin":          "2468",
	})
	if recChildReg.Code != http.StatusCreated {
		t.Fatalf("child register failed %d: %s", recChildReg.Code, recChildReg.Body.String())
	}
	var childResp struct {
		User  User   `json:"user"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recChildReg.Body.Bytes(), &childResp)
	if childResp.User.Role != "child" || !strings.HasPrefix(childResp.User.WalletAddr, "firma1") {
		t.Fatalf("unexpected child user: %+v", childResp.User)
	}

	recForb := doJSONReq(t, h, http.MethodPost, "/api/v1/treasury/mint", childResp.Token, map[string]any{
		"amount_urub": 10000,
	})
	if recForb.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child mint, got %d", recForb.Code)
	}

	for i := 1; i <= maxPinAttempts; i++ {
		recPin := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/kid-login", "", map[string]any{
			"user_id": childResp.User.ID,
			"pin":     "0000",
		})
		if i < maxPinAttempts && recPin.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i, recPin.Code)
		}
		if i == maxPinAttempts && recPin.Code != http.StatusTooManyRequests {
			t.Fatalf("attempt %d: expected 429 lockout, got %d", i, recPin.Code)
		}
	}

	recReset := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members/"+childResp.User.ID+"/reset-pin", adminTok, map[string]any{
		"pin": "1357",
	})
	if recReset.Code != http.StatusOK {
		t.Fatalf("reset pin failed %d: %s", recReset.Code, recReset.Body.String())
	}
	recKidOK := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/kid-login", "", map[string]any{
		"user_id": childResp.User.ID,
		"pin":     "1357",
	})
	if recKidOK.Code != http.StatusOK {
		t.Fatalf("kid login after reset failed %d: %s", recKidOK.Code, recKidOK.Body.String())
	}
}

func TestGoogleOAuthCallbackFlow(t *testing.T) {
	oauthMock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/token":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"mock-access-token","token_type":"Bearer"}`))
		case "/userinfo":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"sub":"google-sub-123","name":"Мария Петрова","email":"maria@example.com"}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer oauthMock.Close()

	srv, _, _ := newTestServer(t, func(c *Config) {
		c.GoogleClientID = "test-client-id"
		c.GoogleClientSecret = "test-client-secret"
		c.GoogleRedirectURL = "http://127.0.0.1:8080/api/v1/auth/google/callback"
		c.GoogleAuthURL = oauthMock.URL + "/auth"
		c.GoogleTokenURL = oauthMock.URL + "/token"
		c.GoogleUserInfoURL = oauthMock.URL + "/userinfo"
	})
	h := srv.Handler()

	recStart := doJSONReq(t, h, http.MethodGet, "/api/v1/auth/google/start?purpose=setup&format=json", "", nil)
	if recStart.Code != http.StatusOK {
		t.Fatalf("google start failed %d: %s", recStart.Code, recStart.Body.String())
	}
	var startResp struct {
		AuthURL string `json:"auth_url"`
		State   string `json:"state"`
	}
	_ = json.Unmarshal(recStart.Body.Bytes(), &startResp)
	if startResp.State == "" || !strings.Contains(startResp.AuthURL, "state="+startResp.State) {
		t.Fatalf("invalid start response: %+v", startResp)
	}

	recCb := doJSONReq(t, h, http.MethodGet, "/api/v1/auth/google/callback?code=fake-code&state="+startResp.State+"&format=json", "", nil)
	if recCb.Code != http.StatusOK {
		t.Fatalf("google callback failed %d: %s", recCb.Code, recCb.Body.String())
	}
	var cbResp struct {
		User  User   `json:"user"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recCb.Body.Bytes(), &cbResp)
	if cbResp.User.Role != "admin" || !cbResp.User.HasGoogle || !strings.HasPrefix(cbResp.User.WalletAddr, "firma1") {
		t.Fatalf("unexpected oauth user: %+v", cbResp.User)
	}

	recReplay := doJSONReq(t, h, http.MethodGet, "/api/v1/auth/google/callback?code=fake-code&state="+startResp.State+"&format=json", "", nil)
	if recReplay.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on state replay, got %d", recReplay.Code)
	}
}

func TestAnnotationOptimisticLockingAndReports(t *testing.T) {
	srv, store, _ := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"display_name": "Папа",
		"login":        "papa",
		"password":     "password123",
	})
	var adminResp struct {
		User  User   `json:"user"`
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &adminResp)

	recMem := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", adminResp.Token, map[string]any{
		"display_name": "Мама",
		"relation":     "Супруга",
		"role":         "parent",
		"login":        "mama",
		"password":     "password123",
	})
	var memResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(recMem.Body.Bytes(), &memResp)

	now := time.Now().UTC().Unix()
	entries := []TxLedgerEntry{
		{
			TxHash: "TX1", MsgIndex: 0, EventIndex: 0, Height: 1, BlockHash: "B1", BlockTimeUTC: now,
			OpKind: "expense", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: "external",
			Denom: DefaultRubDenom, AmountRaw: "25000", OnchainMemo: "Продукты",
		},
		{
			TxHash: "TX2", MsgIndex: 0, EventIndex: 0, Height: 2, BlockHash: "B2", BlockTimeUTC: now,
			OpKind: "expense", SenderAddr: memResp.Member.WalletAddr, RecipientAddr: "external",
			Denom: DefaultRubDenom, AmountRaw: "15000", OnchainMemo: "Аптека",
		},
		{
			TxHash: "TX3", MsgIndex: 0, EventIndex: 0, Height: 3, BlockHash: "B3", BlockTimeUTC: now,
			OpKind: "transfer", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: memResp.Member.WalletAddr,
			Denom: DefaultRubDenom, AmountRaw: "50000", OnchainMemo: "Перевод маме",
		},
		{
			TxHash: "TX4", MsgIndex: 0, EventIndex: 0, Height: 4, BlockHash: "B4", BlockTimeUTC: now,
			OpKind: "vault_deposit", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: "firma1contract",
			Denom: DefaultRubDenom, AmountRaw: "30000", OnchainMemo: "Копилка",
		},
	}
	if err := store.InsertLedgerEntries(ctx, entries, 4, "B4"); err != nil {
		t.Fatalf("insert ledger: %v", err)
	}

	recA1 := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX1/0/annotation", adminResp.Token, map[string]any{
		"category_id":      "food",
		"comment":          "Молоко и хлеб",
		"expected_version": 0,
	})
	if recA1.Code != http.StatusOK {
		t.Fatalf("annotation v1 failed %d: %s", recA1.Code, recA1.Body.String())
	}
	recA2 := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX1/0/annotation", adminResp.Token, map[string]any{
		"category_id":      "food",
		"comment":          "Молоко, хлеб и сыр",
		"expected_version": 1,
	})
	if recA2.Code != http.StatusOK {
		t.Fatalf("annotation v2 failed %d: %s", recA2.Code, recA2.Body.String())
	}
	recConflict := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX1/0/annotation", adminResp.Token, map[string]any{
		"category_id":      "other",
		"comment":          "Устаревшая правка",
		"expected_version": 1,
	})
	if recConflict.Code != http.StatusConflict {
		t.Fatalf("expected 409 Conflict on stale expected_version, got %d: %s", recConflict.Code, recConflict.Body.String())
	}

	for _, period := range []string{"week", "month", "year"} {
		recRep := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period="+period+"&slice=family", adminResp.Token, nil)
		if recRep.Code != http.StatusOK {
			t.Fatalf("report %s failed %d: %s", period, recRep.Code, recRep.Body.String())
		}
		var rep SpendingReport
		_ = json.Unmarshal(recRep.Body.Bytes(), &rep)
		if rep.TotalUrub != 40000 {
			t.Fatalf("period=%s expected family total 40000, got %d", period, rep.TotalUrub)
		}
		if rep.ExcludedInternal != 80000 {
			t.Fatalf("period=%s expected excluded internal 80000, got %d", period, rep.ExcludedInternal)
		}
	}

	recSelf := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=self", adminResp.Token, nil)
	var repSelf SpendingReport
	_ = json.Unmarshal(recSelf.Body.Bytes(), &repSelf)
	if repSelf.TotalUrub != 25000 {
		t.Fatalf("expected self total 25000, got %d", repSelf.TotalUrub)
	}

	recRel := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=relative&member_id="+memResp.Member.ID, adminResp.Token, nil)
	var repRel SpendingReport
	_ = json.Unmarshal(recRel.Body.Bytes(), &repRel)
	if repRel.TotalUrub != 15000 {
		t.Fatalf("expected relative total 15000, got %d", repRel.TotalUrub)
	}

	recMissing := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=relative&member_id=does-not-exist", adminResp.Token, nil)
	if recMissing.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown member_id, got %d: %s", recMissing.Code, recMissing.Body.String())
	}
}

func TestInviteAtomicReservationAndChainErrorPropagation(t *testing.T) {
	srv, store, chain := newTestServer(t, nil)
	h := srv.Handler()

	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":    "Банк Тест",
		"display_name": "Админ",
		"login":        "admin",
		"password":     "secret123",
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup: %d %s", recSetup.Code, recSetup.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &setupResp)

	// Create parent invite
	recInv := doJSONReq(t, h, http.MethodPost, "/api/v1/family/invites", setupResp.Token, map[string]any{"role": "parent"})
	if recInv.Code != http.StatusCreated {
		t.Fatalf("invite create: %d %s", recInv.Code, recInv.Body.String())
	}
	var invResp struct {
		Invite Invite `json:"invite"`
	}
	_ = json.Unmarshal(recInv.Body.Bytes(), &invResp)
	code := invResp.Invite.Code

	// 1. Store-level atomic reservation prevents double claim
	now := time.Now().UTC().Unix()
	if _, err := store.ReserveInvite(context.Background(), code, "pending:one", now); err != nil {
		t.Fatalf("first ReserveInvite failed: %v", err)
	}
	if _, err := store.ReserveInvite(context.Background(), code, "pending:two", now); !errors.Is(err, ErrNotFound) {
		t.Fatalf("expected ErrNotFound on second ReserveInvite, got %v", err)
	}
	if err := store.ReleaseInviteReservation(context.Background(), code, "pending:one"); err != nil {
		t.Fatalf("ReleaseInviteReservation failed: %v", err)
	}

	// 2. Duplicate login during invite-register rolls back reservation so retry succeeds
	recDup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/invite-register", "", map[string]any{
		"code":         code,
		"display_name": "Дубликат",
		"login":        "admin",
		"password":     "password123",
	})
	if recDup.Code != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate login, got %d: %s", recDup.Code, recDup.Body.String())
	}

	recOK := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/invite-register", "", map[string]any{
		"code":         code,
		"display_name": "Мария",
		"login":        "maria",
		"password":     "password123",
	})
	if recOK.Code != http.StatusCreated {
		t.Fatalf("expected 201 after rollback, got %d: %s", recOK.Code, recOK.Body.String())
	}

	recReuse := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/invite-register", "", map[string]any{
		"code":         code,
		"display_name": "Повтор",
		"login":        "other",
		"password":     "password123",
	})
	if recReuse.Code != http.StatusBadRequest && recReuse.Code != http.StatusConflict {
		t.Fatalf("expected 400/409 on reused invite, got %d: %s", recReuse.Code, recReuse.Body.String())
	}

	// 3. Dashboard returns 502 instead of silent zeros when chain fails
	chain.balancesErr = errors.New("rpc unavailable")
	recDash := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", setupResp.Token, nil)
	if recDash.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on chain failure, got %d: %s", recDash.Code, recDash.Body.String())
	}
}

func TestClassifyEventsMulticurrencyAndAllOps(t *testing.T) {
	// 1. CreateToken with technical 1-unit burn -> single currency_create with amount 0
	createEvs := []TxEvent{
		{Type: "message", Attributes: map[string]string{"Owner": "firma1treasury", "TokenID": "uusd", "TokenName": "US Dollar", "TokenSymbol": "USD"}},
		{Type: "message", Attributes: map[string]string{"Owner": "firma1treasury", "TokenID": "uusd", "BurnAmount": "1"}},
	}
	resCreate := classifyEvents("TXCREATE", 10, "H10", 1700000000, "", createEvs)
	if len(resCreate) != 1 || resCreate[0].OpKind != "currency_create" || resCreate[0].Denom != "uusd" || resCreate[0].AmountRaw != "0" {
		t.Fatalf("unexpected create classification: %+v", resCreate)
	}

	// 2. MsgMint resolves real recipient from transfer event (not Owner=treasury)
	mintEvs := []TxEvent{
		{Type: "transfer", Attributes: map[string]string{"sender": "firma1tokenmod", "recipient": "firma1admin", "amount": "50000uusd"}},
		{Type: "message", Attributes: map[string]string{"Owner": "firma1treasury", "TokenID": "uusd", "MintAmount": "50000"}},
	}
	resMint := classifyEvents("TXMINT", 11, "H11", 1700000001, "mint usd", mintEvs)
	if len(resMint) != 1 || resMint[0].OpKind != "emission" || resMint[0].RecipientAddr != "firma1admin" || resMint[0].Denom != "uusd" {
		t.Fatalf("unexpected mint classification: %+v", resMint)
	}

	// 3. MsgBurn with pre-transfer resolves real sender
	burnEvs := []TxEvent{
		{Type: "transfer", Attributes: map[string]string{"sender": "firma1admin", "recipient": "firma1treasury", "amount": "1000uusd"}},
		{Type: "message", Attributes: map[string]string{"Owner": "firma1treasury", "TokenID": "uusd", "BurnAmount": "1000"}},
	}
	resBurn := classifyEvents("TXBURN", 12, "H12", 1700000002, "burn usd", burnEvs)
	if len(resBurn) != 1 || resBurn[0].OpKind != "burn" || resBurn[0].SenderAddr != "firma1admin" || resBurn[0].Denom != "uusd" {
		t.Fatalf("unexpected burn classification: %+v", resBurn)
	}

	// 4. wasm-bonus_awarded, wasm-conversion_rate_updated, wasm-bonus_converted
	domainEvs := []TxEvent{
		{Type: "wasm-bonus_awarded", Attributes: map[string]string{"sender": "firma1parent", "child": "firma1child", "amount_ubonus": "25", "reason": "Мытьё посуды"}},
		{Type: "wasm-conversion_rate_updated", Attributes: map[string]string{"_contract_address": "firma1contract", "denom": "uusd", "amount_per_bonus_num": "200", "bonus_den": "1", "min_convert_ubonus": "1"}},
		{Type: "wasm-bonus_converted", Attributes: map[string]string{"sender": "firma1child", "bonus_burned": "10", "target_denom": "uusd", "amount_out": "2000"}},
	}
	resDom := classifyEvents("TXDOM", 13, "H13", 1700000003, "", domainEvs)
	if len(resDom) != 3 {
		t.Fatalf("expected 3 domain entries, got %d: %+v", len(resDom), resDom)
	}
	if resDom[0].OpKind != "bonus_reward" || resDom[0].OnchainMemo != "Мытьё посуды" {
		t.Fatalf("unexpected bonus_reward: %+v", resDom[0])
	}
	if resDom[1].OpKind != "rate_update" || resDom[1].Denom != "uusd" || resDom[1].AmountRaw != "200" {
		t.Fatalf("unexpected rate_update: %+v", resDom[1])
	}
	if resDom[2].OpKind != "bonus_convert" || resDom[2].Denom != "uusd" || resDom[2].AmountRaw != "2000" {
		t.Fatalf("unexpected bonus_convert: %+v", resDom[2])
	}

	// 5. Multicurrency transfer (uusd/ueur pass, ufct skipped)
	trEvs := []TxEvent{
		{Type: "transfer", Attributes: map[string]string{"sender": "firma1a", "recipient": "firma1b", "amount": "1ufct,2500uusd,1500ueur"}},
	}
	resTr := classifyEvents("TXTR", 14, "H14", 1700000004, "multi", trEvs)
	if len(resTr) != 2 || resTr[0].Denom != "uusd" || resTr[1].Denom != "ueur" {
		t.Fatalf("unexpected multicurrency transfer: %+v", resTr)
	}
}

func TestAnnotationEventIndexIsolation(t *testing.T) {
	srv, store, _ := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	rec := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":    "Тест",
		"display_name": "Админ",
		"login":        "admin",
		"password":     "password123",
	})
	var setupResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)

	if err := store.InsertLedgerEntries(ctx, []TxLedgerEntry{
		{TxHash: "TXMULTI", MsgIndex: 0, EventIndex: 0, Height: 20, BlockHash: "B20", BlockTimeUTC: 1700000020, OpKind: "transfer", SenderAddr: "a", RecipientAddr: "b", Denom: "urub", AmountRaw: "100"},
		{TxHash: "TXMULTI", MsgIndex: 0, EventIndex: 1, Height: 20, BlockHash: "B20", BlockTimeUTC: 1700000020, OpKind: "transfer", SenderAddr: "a", RecipientAddr: "c", Denom: "uusd", AmountRaw: "200"},
	}, 20, "B20"); err != nil {
		t.Fatalf("InsertLedgerEntries: %v", err)
	}

	r0 := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TXMULTI/0/0/annotation", setupResp.Token, map[string]any{
		"category_id":      "internal",
		"comment":          "Подпись 0",
		"expected_version": 0,
	})
	if r0.Code != http.StatusOK {
		t.Fatalf("event 0 annotation failed: %d %s", r0.Code, r0.Body.String())
	}

	r1 := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TXMULTI/0/1/annotation", setupResp.Token, map[string]any{
		"category_id":      "internal",
		"comment":          "Подпись 1",
		"expected_version": 0,
	})
	if r1.Code != http.StatusOK {
		t.Fatalf("event 1 annotation failed: %d %s", r1.Code, r1.Body.String())
	}

	// Stale version on event 1 returns 409 without touching event 0
	rConflict := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TXMULTI/0/1/annotation", setupResp.Token, map[string]any{
		"category_id":      "internal",
		"comment":          "Stale",
		"expected_version": 0,
	})
	if rConflict.Code != http.StatusConflict {
		t.Fatalf("expected 409 on stale event 1, got %d", rConflict.Code)
	}

	entries, err := store.ListLedger(ctx, 10)
	if err != nil {
		t.Fatalf("ListLedger: %v", err)
	}
	found0, found1 := false, false
	for _, e := range entries {
		if e.TxHash == "TXMULTI" && e.EventIndex == 0 && e.Comment == "Подпись 0" {
			found0 = true
		}
		if e.TxHash == "TXMULTI" && e.EventIndex == 1 && e.Comment == "Подпись 1" {
			found1 = true
		}
	}
	if !found0 || !found1 {
		t.Fatalf("expected independent annotations for event 0 and 1, got %+v", entries)
	}
}

func TestMulticurrencyAndBonusEndpoints(t *testing.T) {
	srv, _, chain := newTestServer(t, nil)
	chain.tokens = map[string]TokenInfo{}
	h := srv.Handler()

	rec := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":    "Мультивалютный банк",
		"display_name": "Алексей",
		"login":        "admin",
		"password":     "password123",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", rec.Code, rec.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &setupResp)

	// Create USD with initial_supply=0 -> sends 2 msgs (CreateToken + Burn)
	recCur := doJSONReq(t, h, http.MethodPost, "/api/v1/treasury/currencies", setupResp.Token, map[string]any{
		"denom":          "uusd",
		"initial_supply": 0,
	})
	if recCur.Code != http.StatusCreated {
		t.Fatalf("create currency uusd failed: %d %s", recCur.Code, recCur.Body.String())
	}
	if len(chain.lastMsgs) != 2 {
		t.Fatalf("expected 2 msgs for zero-supply create (CreateToken+Burn), got %d", len(chain.lastMsgs))
	}
	chain.tokens["uusd"] = TokenInfo{TokenID: "uusd", Symbol: "USD", Name: "US Dollar", Decimal: 2, Mintable: true, Burnable: true}
	chain.tokens["ubonus"] = TokenInfo{TokenID: "ubonus", Symbol: "BONUS", Name: "Family Bonus", Decimal: 0, Mintable: true, Burnable: true}

	// Mint USD
	recMint := doJSONReq(t, h, http.MethodPost, "/api/v1/treasury/mint", setupResp.Token, map[string]any{
		"denom":  "uusd",
		"amount": 50000,
	})
	if recMint.Code != http.StatusOK {
		t.Fatalf("mint uusd failed: %d %s", recMint.Code, recMint.Body.String())
	}

	// Burn USD
	recBurn := doJSONReq(t, h, http.MethodPost, "/api/v1/treasury/burn", setupResp.Token, map[string]any{
		"denom":  "uusd",
		"amount": 10000,
	})
	if recBurn.Code != http.StatusOK {
		t.Fatalf("burn uusd failed: %d %s", recBurn.Code, recBurn.Body.String())
	}
	if len(chain.lastMsgs) != 2 {
		t.Fatalf("expected 2 atomic msgs for admin burn (MsgSend+MsgBurn), got %d", len(chain.lastMsgs))
	}

	// Create child & award bonus with reason
	recChild := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", setupResp.Token, map[string]any{
		"display_name": "Дима",
		"role":         "child",
		"pin":          "2468",
	})
	var childResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(recChild.Body.Bytes(), &childResp)

	recAward := doJSONReq(t, h, http.MethodPost, "/api/v1/bonuses/award", setupResp.Token, map[string]any{
		"child_id":      childResp.Member.ID,
		"amount_ubonus": 20,
		"reason":        "Хорошее поведение",
	})
	if recAward.Code != http.StatusOK {
		t.Fatalf("award bonus failed: %d %s", recAward.Code, recAward.Body.String())
	}

	// Update USD conversion rate
	recRate := doJSONReq(t, h, http.MethodPut, "/api/v1/bonuses/rate", setupResp.Token, map[string]any{
		"denom":                "uusd",
		"amount_per_bonus_num": 200,
		"bonus_den":            1,
		"min_convert_ubonus":   1,
	})
	if recRate.Code != http.StatusOK {
		t.Fatalf("update bonus rate failed: %d %s", recRate.Code, recRate.Body.String())
	}
}

func TestTasksAPIRewardsAutoFundAndRejectValidation(t *testing.T) {
	srv, _, chain := newTestServer(t, nil)
	h := srv.Handler()

	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":         "Тест",
		"display_name":      "Папа",
		"login":             "admin",
		"password":          "password123",
		"initial_mint_urub": 100000,
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup: %d %s", recSetup.Code, recSetup.Body.String())
	}
	var setupResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &setupResp)

	recChild := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", setupResp.Token, map[string]any{
		"display_name": "Дима",
		"role":         "child",
		"pin":          "2468",
	})
	if recChild.Code != http.StatusCreated {
		t.Fatalf("create child: %d %s", recChild.Code, recChild.Body.String())
	}
	var childResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(recChild.Body.Bytes(), &childResp)

	recKidLogin := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/kid-login", "", map[string]any{
		"user_id": childResp.Member.ID,
		"pin":     "2468",
	})
	var kidLoginResp struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recKidLogin.Body.Bytes(), &kidLoginResp)

	// Invalid denom ufct rejected
	recBadDenom := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks", setupResp.Token, map[string]any{
		"title":         "Bad",
		"reward_denom":  "ufct",
		"reward_amount": 10,
	})
	if recBadDenom.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for ufct denom, got %d", recBadDenom.Code)
	}

	// Assigning to parent rejected
	recBadAssignee := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks", setupResp.Token, map[string]any{
		"title":         "Parent task",
		"reward_denom":  "uusd",
		"reward_amount": 500,
		"assignee_id":   setupResp.User.ID,
	})
	if recBadAssignee.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for parent assignee, got %d", recBadAssignee.Code)
	}

	// Valid USD recurring task for child
	recCreate := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks", setupResp.Token, map[string]any{
		"title":         "Помыть посуду",
		"description":   "Вечером",
		"reward_denom":  "uusd",
		"reward_amount": 500,
		"assignee_id":   childResp.Member.ID,
		"recurrence":    "daily",
	})
	if recCreate.Code != http.StatusCreated {
		t.Fatalf("create task failed: %d %s", recCreate.Code, recCreate.Body.String())
	}

	// Parent cannot submit child task (403)
	recParentSubmit := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/submit", setupResp.Token, map[string]any{"note": "hi"})
	if recParentSubmit.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent submit, got %d", recParentSubmit.Code)
	}

	// Child submits
	recChildSubmit := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/submit", kidLoginResp.Token, map[string]any{"note": "Помыл!"})
	if recChildSubmit.Code != http.StatusOK {
		t.Fatalf("child submit failed: %d %s", recChildSubmit.Code, recChildSubmit.Body.String())
	}

	// Reject requires non-empty reason
	recEmptyReject := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/reject", setupResp.Token, map[string]any{"reason": "   "})
	if recEmptyReject.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty reject reason, got %d", recEmptyReject.Code)
	}
	recRejectOK := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/reject", setupResp.Token, map[string]any{"reason": "Протри стол"})
	if recRejectOK.Code != http.StatusOK {
		t.Fatalf("reject with reason failed: %d %s", recRejectOK.Code, recRejectOK.Body.String())
	}

	// Configure mock SmartQuery for task 1 (USD) and task 2 (BONUS) and config (pool=10)
	tasksByID := map[uint64]ContractTask{
		1: {
			TaskID:       1,
			Title:        "Помыть посуду",
			RewardDenom:  "uusd",
			RewardAmount: "500",
			RewardUbonus: "0",
			Status:       "submitted",
			Round:        1,
		},
		2: {
			TaskID:       2,
			Title:        "Убрать комнату",
			RewardDenom:  "ubonus",
			RewardAmount: "50",
			RewardUbonus: "50",
			Status:       "submitted",
			Round:        1,
		},
	}
	chain.smartQueryFn = func(queryObj any, out any) error {
		b, _ := json.Marshal(queryObj)
		var m map[string]json.RawMessage
		_ = json.Unmarshal(b, &m)
		if _, ok := m["config"]; ok {
			cfg := ContractConfigView{
				RubDenom:                DefaultRubDenom,
				BonusDenom:              DefaultBonusDenom,
				BonusEmissionPoolUbonus: "10",
			}
			cb, _ := json.Marshal(cfg)
			return json.Unmarshal(cb, out)
		}
		if rawTask, ok := m["task"]; ok {
			var q struct {
				TaskID uint64 `json:"task_id"`
			}
			_ = json.Unmarshal(rawTask, &q)
			if tk, found := tasksByID[q.TaskID]; found {
				tb, _ := json.Marshal(tk)
				return json.Unmarshal(tb, out)
			}
		}
		return nil
	}

	// Approve USD task with insufficient parent balance -> 400
	chain.balances[setupResp.User.WalletAddr] = map[string]int64{"uusd": 200}
	recInsuff := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/approve", setupResp.Token, nil)
	if recInsuff.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for insufficient uusd, got %d: %s", recInsuff.Code, recInsuff.Body.String())
	}

	// Approve USD task with sufficient balance -> 200 and memo contains task title
	chain.balances[setupResp.User.WalletAddr]["uusd"] = 1000
	recApproveUSD := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/1/approve", setupResp.Token, nil)
	if recApproveUSD.Code != http.StatusOK {
		t.Fatalf("approve USD failed: %d %s", recApproveUSD.Code, recApproveUSD.Body.String())
	}
	last := chain.broadcasts[len(chain.broadcasts)-1]
	if last.Memo != "Награда за задание: Помыть посуду" {
		t.Fatalf("unexpected approve memo: %q", last.Memo)
	}

	// Approve BONUS task when pool=10 < 50 -> triggers auto-fund broadcast then approve broadcast
	beforeCount := len(chain.broadcasts)
	recApproveBonus := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/2/approve", setupResp.Token, nil)
	if recApproveBonus.Code != http.StatusOK {
		t.Fatalf("approve bonus failed: %d %s", recApproveBonus.Code, recApproveBonus.Body.String())
	}
	if len(chain.broadcasts) != beforeCount+2 {
		t.Fatalf("expected 2 broadcasts (auto-fund + approve), got %d", len(chain.broadcasts)-beforeCount)
	}
	if chain.broadcasts[beforeCount].Memo != "auto-fund bonus pool" {
		t.Fatalf("expected auto-fund bonus pool memo, got %q", chain.broadcasts[beforeCount].Memo)
	}
	if chain.broadcasts[beforeCount+1].Memo != "Награда за задание: Убрать комнату" {
		t.Fatalf("unexpected bonus approve memo: %q", chain.broadcasts[beforeCount+1].Memo)
	}

	// Non-submitted task must fail with 400 and NOT broadcast MsgMint / auto-fund
	tasksByID[3] = ContractTask{
		TaskID:       3,
		Title:        "Уже принято",
		RewardDenom:  "ubonus",
		RewardAmount: "50",
		RewardUbonus: "50",
		Status:       "approved",
		Round:        2,
	}
	beforeNonSub := len(chain.broadcasts)
	recNonSub := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/3/approve", setupResp.Token, nil)
	if recNonSub.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for non-submitted task, got %d: %s", recNonSub.Code, recNonSub.Body.String())
	}
	if len(chain.broadcasts) != beforeNonSub {
		t.Fatalf("expected 0 broadcasts for non-submitted task, got %d", len(chain.broadcasts)-beforeNonSub)
	}

	// Mismatched expected_round must fail with 409 and NOT broadcast MsgMint / auto-fund
	beforeWrongRound := len(chain.broadcasts)
	recWrongRound := doJSONReq(t, h, http.MethodPost, "/api/v1/tasks/2/approve", setupResp.Token, map[string]any{"expected_round": 99})
	if recWrongRound.Code != http.StatusConflict {
		t.Fatalf("expected 409 for mismatched expected_round, got %d: %s", recWrongRound.Code, recWrongRound.Body.String())
	}
	if len(chain.broadcasts) != beforeWrongRound {
		t.Fatalf("expected 0 broadcasts for mismatched round, got %d", len(chain.broadcasts)-beforeWrongRound)
	}

	// Dashboard must return 502 if secondary denom TotalSupply fails
	chain.supplyErrDenom = DefaultUsdDenom
	recDashErr := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", setupResp.Token, nil)
	if recDashErr.Code != http.StatusBadGateway {
		t.Fatalf("expected 502 on uusd TotalSupply error, got %d: %s", recDashErr.Code, recDashErr.Body.String())
	}
	chain.supplyErrDenom = ""
}

func TestIndexerTaskRewardAndReportExclusion(t *testing.T) {
	entries := classifyEvents("HASH1", 10, "BH10", 1700000100, "approve_task", []TxEvent{
		{
			Type: "wasm-task_approved",
			Attributes: map[string]string{
				"_contract_address": "firma1contract",
				"approver":          "firma1parent",
				"assignee":          "firma1child",
				"title":             "Помыть посуду",
				"reward_denom":      "uusd",
				"reward_amount":     "500",
			},
		},
	})
	if len(entries) != 1 {
		t.Fatalf("expected 1 ledger entry, got %d", len(entries))
	}
	e := entries[0]
	if e.OpKind != "task_reward" || e.Denom != "uusd" || e.AmountRaw != "500" || e.SenderAddr != "firma1parent" || e.RecipientAddr != "firma1child" {
		t.Fatalf("unexpected task_reward entry: %+v", e)
	}
	if e.OnchainMemo != "Награда за задание: Помыть посуду" {
		t.Fatalf("expected fallback title memo, got %q", e.OnchainMemo)
	}

	// Verify transfer indexing allows uusd/ueur and ignores ufct
	trEntries := classifyEvents("HASH2", 11, "BH11", 1700000200, "usd transfer", []TxEvent{
		{
			Type: "transfer",
			Attributes: map[string]string{
				"sender":    "firma1parent",
				"recipient": "firma1child",
				"amount":    "500uusd,100ufct,250ueur",
			},
		},
	})
	if len(trEntries) != 2 {
		t.Fatalf("expected 2 transfer entries (uusd+ueur), got %d", len(trEntries))
	}

	// Verify BuildReport excludes task_reward in urub from external expenses
	dir := t.TempDir()
	store, err := OpenStore(dir + "/rep.db")
	if err != nil {
		t.Fatalf("OpenStore: %v", err)
	}
	defer store.Close()
	now := time.Now().UTC()
	ctx := context.Background()
	if err := store.InsertLedgerEntries(ctx, []TxLedgerEntry{
		{
			TxHash:        "TXEXP",
			MsgIndex:      0,
			EventIndex:    0,
			Height:        1,
			BlockHash:     "B1",
			BlockTimeUTC:  now.Unix(),
			OpKind:        "expense",
			SenderAddr:    "firma1parent",
			RecipientAddr: "external",
			Denom:         DefaultRubDenom,
			AmountRaw:     "12000",
			OnchainMemo:   "Продукты",
		},
		{
			TxHash:        "TXREWARD",
			MsgIndex:      0,
			EventIndex:    0,
			Height:        2,
			BlockHash:     "B2",
			BlockTimeUTC:  now.Unix(),
			OpKind:        "task_reward",
			SenderAddr:    "firma1parent",
			RecipientAddr: "firma1child",
			Denom:         DefaultRubDenom,
			AmountRaw:     "50000",
			OnchainMemo:   "Награда за задание: Уборка",
		},
	}, 2, "B2"); err != nil {
		t.Fatalf("InsertLedgerEntries: %v", err)
	}
	rep, err := store.BuildReport(ctx, "month", "family", "firma1parent", now, time.UTC)
	if err != nil {
		t.Fatalf("BuildReport: %v", err)
	}
	if rep.TotalUrub != 12000 {
		t.Fatalf("expected TotalUrub=12000 (task_reward excluded), got %d", rep.TotalUrub)
	}
	if rep.ExcludedInternal != 50000 {
		t.Fatalf("expected ExcludedInternal=50000, got %d", rep.ExcludedInternal)
	}
}
