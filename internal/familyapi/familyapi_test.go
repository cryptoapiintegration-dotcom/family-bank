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

type mockChainClient struct {
	height         int64
	balances       map[string]map[string]int64
	balancesErr    error
	supply         map[string]int64
	broadcastCount int
}

func newMockChain() *mockChainClient {
	return &mockChainClient{
		height:   10,
		balances: make(map[string]map[string]int64),
		supply:   map[string]int64{DefaultRubDenom: 1000000},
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
	return m.supply[denom], nil
}

func (m *mockChainClient) TokenExists(ctx context.Context, tokenID string) (bool, error) {
	return true, nil
}

func (m *mockChainClient) BroadcastMsgs(ctx context.Context, priv *secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error) {
	m.broadcastCount++
	m.height++
	return &TxResult{
		TxHash: "TXHASH" + string(rune('A'+m.broadcastCount)),
		Height: m.height,
		Code:   0,
		Time:   time.Now().UTC(),
	}, nil
}

func (m *mockChainClient) SmartQuery(ctx context.Context, contractAddr string, queryObj any, out any) error {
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
