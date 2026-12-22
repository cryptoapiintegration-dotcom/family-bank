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
		ContractAddr: "fbank1contracttestaddress",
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
	if !strings.HasPrefix(addr, "fbank1") {
		t.Fatalf("expected fbank1 prefix, got %s", addr)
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
	if st["initialized"] != false || st["google_enabled"] != false || st["address_prefix"] != "fbank" {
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
	if setupResp.User.Role != "admin" || !strings.HasPrefix(setupResp.User.WalletAddr, "fbank1") {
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
	if childResp.User.Role != "child" || !strings.HasPrefix(childResp.User.WalletAddr, "fbank1") {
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
	if cbResp.User.Role != "admin" || !cbResp.User.HasGoogle || !strings.HasPrefix(cbResp.User.WalletAddr, "fbank1") {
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

func TestTxFilteringAndChildRoleIsolation(t *testing.T) {
	srv, store, chain := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	// Setup admin
	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":         "Семейный банк",
		"display_name":      "Алексей",
		"login":             "admin",
		"password":          "password123",
		"initial_mint_urub": 0,
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup status=%d body=%s", recSetup.Code, recSetup.Body.String())
	}
	var adminResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	if err := json.Unmarshal(recSetup.Body.Bytes(), &adminResp); err != nil {
		t.Fatalf("unmarshal admin setup: %v", err)
	}

	// Create parent Maria
	recParent := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", adminResp.Token, map[string]any{
		"display_name": "Мария",
		"role":         "parent",
		"login":        "maria",
		"password":     "password123",
	})
	if recParent.Code != http.StatusCreated {
		t.Fatalf("create parent status=%d body=%s", recParent.Code, recParent.Body.String())
	}
	var parentResp struct {
		Member User `json:"member"`
	}
	if err := json.Unmarshal(recParent.Body.Bytes(), &parentResp); err != nil {
		t.Fatalf("unmarshal parent: %v", err)
	}

	// Create child Dima (PIN 2468)
	recChild := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", adminResp.Token, map[string]any{
		"display_name": "Дима",
		"role":         "child",
		"pin":          "2468",
	})
	if recChild.Code != http.StatusCreated {
		t.Fatalf("create child status=%d body=%s", recChild.Code, recChild.Body.String())
	}
	var childResp struct {
		Member User `json:"member"`
	}
	if err := json.Unmarshal(recChild.Body.Bytes(), &childResp); err != nil {
		t.Fatalf("unmarshal child: %v", err)
	}

	// Login as child via PIN
	recChildLogin := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/kid-login", "", map[string]any{
		"user_id": childResp.Member.ID,
		"pin":     "2468",
	})
	if recChildLogin.Code != http.StatusOK {
		t.Fatalf("child login status=%d body=%s", recChildLogin.Code, recChildLogin.Body.String())
	}
	var childLoginResp struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(recChildLogin.Body.Bytes(), &childLoginResp); err != nil {
		t.Fatalf("unmarshal child login: %v", err)
	}

	// Configure dynamic extra currency (ugbp) + mock vaults (one parent, one child)
	chain.tokens = map[string]TokenInfo{
		DefaultRubDenom:   {TokenID: DefaultRubDenom, Name: "Family Ruble", Symbol: "RUB", Decimal: 2},
		DefaultUsdDenom:   {TokenID: DefaultUsdDenom, Name: "US Dollar", Symbol: "USD", Decimal: 2},
		DefaultBonusDenom: {TokenID: DefaultBonusDenom, Name: "Family Bonus", Symbol: "BONUS", Decimal: 0},
		"ugbp":            {TokenID: "ugbp", Name: "British Pound", Symbol: "GBP", Decimal: 2},
		"ufct":            {TokenID: "ufct", Name: "FirmaChain", Symbol: "FCT", Decimal: 18},
	}
	chain.tokenDenoms = []string{DefaultRubDenom, DefaultUsdDenom, DefaultBonusDenom, "ugbp"}
	chain.supply["ugbp"] = 77700
	chain.supply["ufct"] = 999999999

	chain.smartQueryFn = func(queryObj any, out any) error {
		b, _ := json.Marshal(queryObj)
		qStr := string(b)
		if strings.Contains(qStr, `"vaults"`) {
			resp := map[string]any{
				"vaults": []map[string]any{
					{"vault_id": 1, "owner": parentResp.Member.WalletAddr, "title": "Копилка Марии", "principal": "50000", "accrued_unpaid": "0", "total_interest_earned": "0", "rate_bps": 1000, "last_accrual_ts": 1700000000},
					{"vault_id": 2, "owner": childResp.Member.WalletAddr, "title": "Копилка Димы", "principal": "10000", "accrued_unpaid": "0", "total_interest_earned": "0", "rate_bps": 1200, "last_accrual_ts": 1700000000},
				},
			}
			raw, _ := json.Marshal(resp)
			return json.Unmarshal(raw, out)
		}
		return nil
	}

	// Seed ledger entries covering admin, parent, child, rate_update, and bonus_convert
	now := time.Now().UTC().Unix()
	if err := store.InsertLedgerEntries(ctx, []TxLedgerEntry{
		{
			TxHash: "TX_ADMIN_MARIA_RUB", MsgIndex: 0, EventIndex: 0, Height: 10, BlockHash: "B10", BlockTimeUTC: now - 50,
			OpKind: "transfer", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: parentResp.Member.WalletAddr,
			Denom: DefaultRubDenom, AmountRaw: "100000", OnchainMemo: "Бюджет Марии",
		},
		{
			TxHash: "TX_MARIA_EXP_USD", MsgIndex: 0, EventIndex: 0, Height: 11, BlockHash: "B11", BlockTimeUTC: now - 40,
			OpKind: "expense", SenderAddr: parentResp.Member.WalletAddr, RecipientAddr: "external",
			Denom: DefaultUsdDenom, AmountRaw: "2500", OnchainMemo: "Книги USD",
		},
		{
			TxHash: "TX_ADMIN_DIMA_RUB", MsgIndex: 0, EventIndex: 0, Height: 12, BlockHash: "B12", BlockTimeUTC: now - 30,
			OpKind: "transfer", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: childResp.Member.WalletAddr,
			Denom: DefaultRubDenom, AmountRaw: "5000", OnchainMemo: "Карманные Диме",
		},
		{
			TxHash: "TX_DIMA_BONUS", MsgIndex: 0, EventIndex: 0, Height: 13, BlockHash: "B13", BlockTimeUTC: now - 20,
			OpKind: "bonus_reward", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: childResp.Member.WalletAddr,
			Denom: DefaultBonusDenom, AmountRaw: "40", OnchainMemo: "Хорошее поведение",
		},
		{
			TxHash: "TX_DIMA_CONVERT", MsgIndex: 0, EventIndex: 0, Height: 14, BlockHash: "B14", BlockTimeUTC: now - 10,
			OpKind: "bonus_convert", SenderAddr: childResp.Member.WalletAddr, RecipientAddr: childResp.Member.WalletAddr,
			Denom: DefaultUsdDenom, AmountRaw: "2000", OnchainMemo: "Конвертация 10 ★ → uusd",
		},
		{
			TxHash: "TX_RATE_UPDATE", MsgIndex: 0, EventIndex: 0, Height: 15, BlockHash: "B15", BlockTimeUTC: now - 5,
			OpKind: "rate_update", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: "firma1contracttestaddress",
			Denom: DefaultRubDenom, AmountRaw: "1000", OnchainMemo: "Новый курс",
		},
	}, 15, "B15"); err != nil {
		t.Fatalf("InsertLedgerEntries: %v", err)
	}

	// 1. Admin filters by member_id + denom (excludes rate_update)
	recAdminRub := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+adminResp.User.ID+"&denom=urub", adminResp.Token, nil)
	if recAdminRub.Code != http.StatusOK {
		t.Fatalf("admin urub txs status=%d body=%s", recAdminRub.Code, recAdminRub.Body.String())
	}
	var adminRubBody struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(recAdminRub.Body.Bytes(), &adminRubBody)
	if len(adminRubBody.Transactions) != 2 {
		t.Fatalf("expected 2 urub txs for admin (rate_update excluded), got %d: %+v", len(adminRubBody.Transactions), adminRubBody.Transactions)
	}
	for _, tx := range adminRubBody.Transactions {
		if tx.OpKind == "rate_update" {
			t.Fatalf("rate_update must be excluded from account statement")
		}
	}

	// 2. Child bonus account (member_id + denom=ubonus) includes bonus_reward AND bonus_convert
	recDimaBonus := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+childResp.Member.ID+"&denom=ubonus", adminResp.Token, nil)
	if recDimaBonus.Code != http.StatusOK {
		t.Fatalf("dima bonus txs status=%d body=%s", recDimaBonus.Code, recDimaBonus.Body.String())
	}
	var dimaBonusBody struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(recDimaBonus.Body.Bytes(), &dimaBonusBody)
	if len(dimaBonusBody.Transactions) != 2 {
		t.Fatalf("expected 2 ubonus txs for child (bonus_reward + bonus_convert), got %d: %+v", len(dimaBonusBody.Transactions), dimaBonusBody.Transactions)
	}

	// 3. Filter by IBAN (valid, invalid -> 400, unknown -> 404)
	mariaRubIBAN, err := DeriveFamilyIBAN(parentResp.Member.WalletAddr, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN: %v", err)
	}
	recByIBAN := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?iban="+mariaRubIBAN, adminResp.Token, nil)
	if recByIBAN.Code != http.StatusOK {
		t.Fatalf("txs by iban status=%d body=%s", recByIBAN.Code, recByIBAN.Body.String())
	}
	var ibanBody struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(recByIBAN.Body.Bytes(), &ibanBody)
	if len(ibanBody.Transactions) != 1 || ibanBody.Transactions[0].TxHash != "TX_ADMIN_MARIA_RUB" {
		t.Fatalf("expected 1 tx for Maria RUB IBAN, got %+v", ibanBody.Transactions)
	}

	recBadIBAN := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?iban=INVALID_IBAN", adminResp.Token, nil)
	if recBadIBAN.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid iban, got %d", recBadIBAN.Code)
	}

	_, unknownAddr, err := GenerateWallet()
	if err != nil {
		t.Fatalf("GenerateWallet unknown: %v", err)
	}
	unknownIBAN, err := DeriveFamilyIBAN(unknownAddr, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN unknown: %v", err)
	}
	recUnknownIBAN := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?iban="+unknownIBAN, adminResp.Token, nil)
	if recUnknownIBAN.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown iban, got %d body=%s", recUnknownIBAN.Code, recUnknownIBAN.Body.String())
	}

	// 4. Filter by op_kind and q
	recOpKind := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?op_kind=expense&q=%D0%BA%D0%BD%D0%B8%D0%B3%D0%B8", adminResp.Token, nil)
	if recOpKind.Code != http.StatusOK {
		t.Fatalf("op_kind+q status=%d", recOpKind.Code)
	}
	var opKindBody struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(recOpKind.Body.Bytes(), &opKindBody)
	if len(opKindBody.Transactions) != 1 || opKindBody.Transactions[0].TxHash != "TX_MARIA_EXP_USD" {
		t.Fatalf("expected TX_MARIA_EXP_USD, got %+v", opKindBody.Transactions)
	}

	// 5. Child role isolation: 403 on foreign member_id, foreign addr, foreign iban, and reports
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+parentResp.Member.ID, childLoginResp.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child querying parent member_id, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?addr="+parentResp.Member.WalletAddr, childLoginResp.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child querying parent addr, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?iban="+mariaRubIBAN, childLoginResp.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child querying parent iban, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=family", childLoginResp.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child querying reports, got %d", rec.Code)
	}

	// 6. Child GET /api/v1/txs without filter returns ONLY child's own txs (3 of 6)
	recChildOwn := doJSONReq(t, h, http.MethodGet, "/api/v1/txs", childLoginResp.Token, nil)
	if recChildOwn.Code != http.StatusOK {
		t.Fatalf("child own txs status=%d body=%s", recChildOwn.Code, recChildOwn.Body.String())
	}
	var childOwnBody struct {
		Transactions []TxLedgerEntry `json:"transactions"`
	}
	_ = json.Unmarshal(recChildOwn.Body.Bytes(), &childOwnBody)
	if len(childOwnBody.Transactions) != 3 {
		t.Fatalf("expected 3 own txs for child, got %d: %+v", len(childOwnBody.Transactions), childOwnBody.Transactions)
	}
	for _, tx := range childOwnBody.Transactions {
		if tx.SenderAddr != childResp.Member.WalletAddr && tx.RecipientAddr != childResp.Member.WalletAddr {
			t.Fatalf("foreign tx leaked to child: %+v", tx)
		}
	}

	// 7. Child GET /api/v1/dashboard filters transactions & vaults, keeps members, and admin dashboard has dynamic total_supply_by_denom
	recChildDash := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", childLoginResp.Token, nil)
	if recChildDash.Code != http.StatusOK {
		t.Fatalf("child dashboard status=%d body=%s", recChildDash.Code, recChildDash.Body.String())
	}
	var childDash struct {
		Members            []User           `json:"members"`
		Transactions       []TxLedgerEntry  `json:"transactions"`
		Vaults             []VaultWithPreview      `json:"vaults"`
		TotalSupplyByDenom map[string]int64 `json:"total_supply_by_denom"`
	}
	if err := json.Unmarshal(recChildDash.Body.Bytes(), &childDash); err != nil {
		t.Fatalf("unmarshal child dash: %v", err)
	}
	if len(childDash.Members) != 3 {
		t.Fatalf("expected all 3 members in child dashboard for address book, got %d", len(childDash.Members))
	}
	if len(childDash.Transactions) != 3 {
		t.Fatalf("expected 3 filtered txs in child dashboard, got %d", len(childDash.Transactions))
	}
	if len(childDash.Vaults) != 1 || childDash.Vaults[0].Owner != childResp.Member.WalletAddr {
		t.Fatalf("expected only child's vault in child dashboard, got %+v", childDash.Vaults)
	}
	if len(childDash.TotalSupplyByDenom) != 0 {
		t.Fatalf("total_supply_by_denom must not leak to child, got %+v", childDash.TotalSupplyByDenom)
	}

	// Admin dashboard has dynamic total_supply_by_denom (ugbp present, ufct excluded)
	recAdminDash := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", adminResp.Token, nil)
	if recAdminDash.Code != http.StatusOK {
		t.Fatalf("admin dashboard status=%d body=%s", recAdminDash.Code, recAdminDash.Body.String())
	}
	var adminDash struct {
		TotalSupplyByDenom map[string]int64 `json:"total_supply_by_denom"`
	}
	if err := json.Unmarshal(recAdminDash.Body.Bytes(), &adminDash); err != nil {
		t.Fatalf("unmarshal admin dash: %v", err)
	}
	if adminDash.TotalSupplyByDenom["ugbp"] != 77700 {
		t.Fatalf("expected dynamic total_supply_by_denom[ugbp]=77700 for admin, got %+v", adminDash.TotalSupplyByDenom)
	}
	if _, hasUfct := adminDash.TotalSupplyByDenom["ufct"]; hasUfct {
		t.Fatalf("ufct must not be included in total_supply_by_denom")
	}
}

func TestRoleAccountVisibilityAndCBSettingsToggle(t *testing.T) {
	srv, store, chain := newTestServer(t, nil)
	h := srv.Handler()
	ctx := context.Background()

	// Setup admin (Алексей)
	recSetup := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/setup", "", map[string]any{
		"bank_name":         "Семейный банк",
		"display_name":      "Алексей",
		"login":             "admin",
		"password":          "password123",
		"initial_mint_urub": 0,
	})
	if recSetup.Code != http.StatusCreated {
		t.Fatalf("setup status=%d body=%s", recSetup.Code, recSetup.Body.String())
	}
	var adminResp struct {
		Token string `json:"token"`
		User  User   `json:"user"`
	}
	_ = json.Unmarshal(recSetup.Body.Bytes(), &adminResp)

	// Create parent (Мария)
	recParent := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", adminResp.Token, map[string]any{
		"display_name": "Мария",
		"role":         "parent",
		"login":        "maria",
		"password":     "password123",
	})
	if recParent.Code != http.StatusCreated {
		t.Fatalf("create parent status=%d body=%s", recParent.Code, recParent.Body.String())
	}
	var parentResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(recParent.Body.Bytes(), &parentResp)

	recParentLogin := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/login", "", map[string]any{
		"login":    "maria",
		"password": "password123",
	})
	if recParentLogin.Code != http.StatusOK {
		t.Fatalf("parent login status=%d body=%s", recParentLogin.Code, recParentLogin.Body.String())
	}
	var parentLogin struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recParentLogin.Body.Bytes(), &parentLogin)

	// Create child (Дима)
	recChild := doJSONReq(t, h, http.MethodPost, "/api/v1/family/members", adminResp.Token, map[string]any{
		"display_name":     "Дима",
		"role":             "child",
		"pin":              "2468",
		"daily_limit_urub": 2000,
	})
	if recChild.Code != http.StatusCreated {
		t.Fatalf("create child status=%d body=%s", recChild.Code, recChild.Body.String())
	}
	var childResp struct {
		Member User `json:"member"`
	}
	_ = json.Unmarshal(recChild.Body.Bytes(), &childResp)

	recChildLogin := doJSONReq(t, h, http.MethodPost, "/api/v1/auth/kid-login", "", map[string]any{
		"user_id": childResp.Member.ID,
		"pin":     "2468",
	})
	if recChildLogin.Code != http.StatusOK {
		t.Fatalf("child login status=%d body=%s", recChildLogin.Code, recChildLogin.Body.String())
	}
	var childLogin struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(recChildLogin.Body.Bytes(), &childLogin)

	// Seed balances, supplies, contract reserves, and 3 vaults (admin, parent, child)
	chain.balances[adminResp.User.WalletAddr] = map[string]int64{DefaultRubDenom: 500000, DefaultBonusDenom: 100}
	chain.balances[parentResp.Member.WalletAddr] = map[string]int64{DefaultRubDenom: 100000, DefaultBonusDenom: 20}
	chain.balances[childResp.Member.WalletAddr] = map[string]int64{DefaultRubDenom: 5000, DefaultBonusDenom: 30}
	chain.supply[DefaultRubDenom] = 605000
	chain.supply[DefaultBonusDenom] = 150
	chain.tokens = map[string]TokenInfo{
		DefaultRubDenom:   {TokenID: DefaultRubDenom, Name: "Family Ruble", Symbol: "RUB", Decimal: 2, TotalSupply: 605000},
		DefaultBonusDenom: {TokenID: DefaultBonusDenom, Name: "Family Bonus", Symbol: "BONUS", Decimal: 0, TotalSupply: 150},
	}
	chain.tokenDenoms = []string{DefaultRubDenom, DefaultBonusDenom}
	chain.smartQueryFn = func(queryObj any, out any) error {
		b, _ := json.Marshal(queryObj)
		qStr := string(b)
		if strings.Contains(qStr, `"config"`) {
			resp := map[string]any{
				"rub_denom":                     DefaultRubDenom,
				"bonus_denom":                   DefaultBonusDenom,
				"urub_per_bonus_num":            1000,
				"bonus_den":                     1,
				"min_convert_ubonus":            "1",
				"interest_reserve_urub":         "99000",
				"bonus_redemption_reserve_urub": "88000",
				"bonus_emission_pool_ubonus":    "777",
			}
			raw, _ := json.Marshal(resp)
			return json.Unmarshal(raw, out)
		}
		if strings.Contains(qStr, `"vaults"`) {
			resp := map[string]any{
				"vaults": []map[string]any{
					{"vault_id": 1, "owner": adminResp.User.WalletAddr, "title": "Копилка Центробанка", "principal": "200000", "accrued_unpaid": "0", "total_interest_earned": "0", "rate_bps": 1000, "last_accrual_ts": 1700000000},
					{"vault_id": 2, "owner": parentResp.Member.WalletAddr, "title": "Копилка Марии", "principal": "50000", "accrued_unpaid": "0", "total_interest_earned": "0", "rate_bps": 1000, "last_accrual_ts": 1700000000},
					{"vault_id": 3, "owner": childResp.Member.WalletAddr, "title": "Копилка Димы", "principal": "10000", "accrued_unpaid": "0", "total_interest_earned": "0", "rate_bps": 1200, "last_accrual_ts": 1700000000},
				},
			}
			raw, _ := json.Marshal(resp)
			return json.Unmarshal(raw, out)
		}
		return nil
	}

	now := time.Now().UTC().Unix()
	if err := store.InsertLedgerEntries(ctx, []TxLedgerEntry{
		{TxHash: "TX_ADMIN_EMIT", MsgIndex: 0, EventIndex: 0, Height: 10, BlockHash: "B10", BlockTimeUTC: now - 70, OpKind: "emission", SenderAddr: "treasury", RecipientAddr: adminResp.User.WalletAddr, Denom: DefaultRubDenom, AmountRaw: "500000", OnchainMemo: "Эмиссия казны"},
		{TxHash: "TX_ADMIN_EXP", MsgIndex: 0, EventIndex: 0, Height: 11, BlockHash: "B11", BlockTimeUTC: now - 60, OpKind: "expense", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: "external", Denom: DefaultRubDenom, AmountRaw: "15000", OnchainMemo: "Личная трата админа"},
		{TxHash: "TX_ADMIN_TO_PARENT", MsgIndex: 0, EventIndex: 0, Height: 12, BlockHash: "B12", BlockTimeUTC: now - 50, OpKind: "transfer", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: parentResp.Member.WalletAddr, Denom: DefaultRubDenom, AmountRaw: "100000", OnchainMemo: "Бюджет Марии"},
		{TxHash: "TX_PARENT_TO_ADMIN", MsgIndex: 0, EventIndex: 0, Height: 13, BlockHash: "B13", BlockTimeUTC: now - 40, OpKind: "transfer", SenderAddr: parentResp.Member.WalletAddr, RecipientAddr: adminResp.User.WalletAddr, Denom: DefaultRubDenom, AmountRaw: "10000", OnchainMemo: "Возврат в казну"},
		{TxHash: "TX_PARENT_EXP", MsgIndex: 0, EventIndex: 0, Height: 14, BlockHash: "B14", BlockTimeUTC: now - 30, OpKind: "expense", SenderAddr: parentResp.Member.WalletAddr, RecipientAddr: "external", Denom: DefaultRubDenom, AmountRaw: "8000", OnchainMemo: "Продукты"},
		{TxHash: "TX_ADMIN_TO_CHILD", MsgIndex: 0, EventIndex: 0, Height: 15, BlockHash: "B15", BlockTimeUTC: now - 20, OpKind: "transfer", SenderAddr: adminResp.User.WalletAddr, RecipientAddr: childResp.Member.WalletAddr, Denom: DefaultRubDenom, AmountRaw: "5000", OnchainMemo: "Карманные"},
		{TxHash: "TX_CHILD_EXP", MsgIndex: 0, EventIndex: 0, Height: 16, BlockHash: "B16", BlockTimeUTC: now - 10, OpKind: "expense", SenderAddr: childResp.Member.WalletAddr, RecipientAddr: "external", Denom: DefaultRubDenom, AmountRaw: "1000", OnchainMemo: "Мороженое"},
	}, 16, "B16"); err != nil {
		t.Fatalf("InsertLedgerEntries: %v", err)
	}

	// -------------------------------------------------------------------------
	// 1. Child isolation: no foreign balances, no total_supply/reserves, 403 on foreign annotation & settings
	// -------------------------------------------------------------------------
	for _, endpoint := range []string{"/api/v1/dashboard", "/api/v1/family/members"} {
		rec := doJSONReq(t, h, http.MethodGet, endpoint, childLogin.Token, nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("child %s status=%d body=%s", endpoint, rec.Code, rec.Body.String())
		}
		var body map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &body)
		if int64(body["grand_total_urub"].(float64)) != 5000 {
			t.Fatalf("child %s grand_total_urub must only include own balance (5000), got %v", endpoint, body["grand_total_urub"])
		}
		members := body["members"].([]any)
		if len(members) != 3 {
			t.Fatalf("child %s expected 3 members (self + 2 recipients), got %d", endpoint, len(members))
		}
		for _, rawM := range members {
			m := rawM.(map[string]any)
			if m["id"] == childResp.Member.ID {
				if int64(m["rub_balance_urub"].(float64)) != 5000 {
					t.Fatalf("child own rub_balance_urub expected 5000, got %v", m["rub_balance_urub"])
				}
				if int64(m["daily_limit_urub"].(float64)) != 2000 {
					t.Fatalf("child own daily_limit_urub expected 2000, got %v", m["daily_limit_urub"])
				}
			} else {
				for _, forbiddenKey := range []string{"balances", "rub_balance_urub", "bonus_balance_ubonus", "daily_limit_urub", "has_password", "has_pin", "has_google", "login"} {
					if _, exists := m[forbiddenKey]; exists {
						t.Fatalf("child %s leaked %q on foreign member %v", endpoint, forbiddenKey, m["id"])
					}
				}
				if m["iban"] == "" || m["wallet_addr"] == "" {
					t.Fatalf("child %s recipient missing iban/wallet_addr: %+v", endpoint, m)
				}
			}
		}
		if endpoint == "/api/v1/dashboard" {
			if int64(body["total_supply_urub"].(float64)) != 0 {
				t.Fatalf("child dashboard leaked total_supply_urub=%v", body["total_supply_urub"])
			}
			if len(body["total_supply_by_denom"].(map[string]any)) != 0 {
				t.Fatalf("child dashboard leaked total_supply_by_denom=%v", body["total_supply_by_denom"])
			}
			cfg := body["contract_config"].(map[string]any)
			if cfg["interest_reserve_urub"] != "0" || cfg["bonus_redemption_reserve_urub"] != "0" || cfg["bonus_emission_pool_ubonus"] != "0" {
				t.Fatalf("child dashboard leaked contract_config reserves: %+v", cfg)
			}
			for _, rawC := range body["currencies"].([]any) {
				c := rawC.(map[string]any)
				if int64(c["total_supply"].(float64)) != 0 {
					t.Fatalf("child dashboard leaked currency total_supply: %+v", c)
				}
			}
		}
	}

	recChildCur := doJSONReq(t, h, http.MethodGet, "/api/v1/treasury/currencies", childLogin.Token, nil)
	if recChildCur.Code != http.StatusOK {
		t.Fatalf("child currencies status=%d", recChildCur.Code)
	}
	var childCurBody struct {
		Currencies []TokenInfo `json:"currencies"`
	}
	_ = json.Unmarshal(recChildCur.Body.Bytes(), &childCurBody)
	for _, c := range childCurBody.Currencies {
		if c.TotalSupply != 0 {
			t.Fatalf("child /treasury/currencies leaked total_supply: %+v", c)
		}
	}

	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX_PARENT_EXP/0/annotation", childLogin.Token, map[string]any{"comment": "hack"}); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child annotating parent tx, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX_CHILD_EXP/0/annotation", childLogin.Token, map[string]any{"comment": "вкусное"}); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for child annotating own tx, got %d body=%s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/family/settings", childLogin.Token, map[string]any{"show_cb_accounts_to_parents": true}); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for child updating settings, got %d", rec.Code)
	}

	// -------------------------------------------------------------------------
	// 2. Parent default (show_cb_accounts_to_parents = false)
	// -------------------------------------------------------------------------
	adminRubIBAN, err := DeriveFamilyIBAN(adminResp.User.WalletAddr, DefaultRubDenom)
	if err != nil {
		t.Fatalf("DeriveFamilyIBAN admin: %v", err)
	}

	recParentDash := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", parentLogin.Token, nil)
	if recParentDash.Code != http.StatusOK {
		t.Fatalf("parent dashboard status=%d body=%s", recParentDash.Code, recParentDash.Body.String())
	}
	var parentDash struct {
		ShowCB             bool               `json:"show_cb_accounts_to_parents"`
		GrandTotalUrub     int64              `json:"grand_total_urub"`
		TotalSupplyUrub    int64              `json:"total_supply_urub"`
		TotalSupplyByDenom map[string]int64   `json:"total_supply_by_denom"`
		ContractConfig     ContractConfigView `json:"contract_config"`
		Currencies         []TokenInfo        `json:"currencies"`
		Members            []User             `json:"members"`
		Vaults             []VaultWithPreview `json:"vaults"`
		Transactions       []TxLedgerEntry    `json:"transactions"`
	}
	_ = json.Unmarshal(recParentDash.Body.Bytes(), &parentDash)
	if parentDash.ShowCB {
		t.Fatalf("expected show_cb_accounts_to_parents=false by default")
	}
	if len(parentDash.Members) != 2 {
		t.Fatalf("parent (false) expected 2 members (parent+child), got %d", len(parentDash.Members))
	}
	for _, m := range parentDash.Members {
		if m.Role == "admin" {
			t.Fatalf("admin must be excluded from parent dashboard members when false")
		}
	}
	if parentDash.GrandTotalUrub != 105000 {
		t.Fatalf("parent (false) grand_total_urub expected 105000, got %d", parentDash.GrandTotalUrub)
	}
	if len(parentDash.Vaults) != 2 {
		t.Fatalf("parent (false) expected 2 vaults (excluding admin), got %d", len(parentDash.Vaults))
	}
	if parentDash.TotalSupplyUrub != 0 || len(parentDash.TotalSupplyByDenom) != 0 {
		t.Fatalf("parent (false) leaked total_supply: %d %+v", parentDash.TotalSupplyUrub, parentDash.TotalSupplyByDenom)
	}
	if parentDash.ContractConfig.InterestReserveUrub != "0" || parentDash.ContractConfig.BonusRedemptionReserveUrub != "0" || parentDash.ContractConfig.BonusEmissionPoolUbonus != "0" {
		t.Fatalf("parent (false) leaked contract reserves: %+v", parentDash.ContractConfig)
	}
	for _, c := range parentDash.Currencies {
		if c.TotalSupply != 0 {
			t.Fatalf("parent (false) leaked currency total_supply: %+v", c)
		}
	}

	// Verify /api/v1/vaults also excludes admin vault
	recParentVaults := doJSONReq(t, h, http.MethodGet, "/api/v1/vaults", parentLogin.Token, nil)
	var parentVaultsBody struct {
		Vaults []VaultWithPreview `json:"vaults"`
	}
	_ = json.Unmarshal(recParentVaults.Body.Bytes(), &parentVaultsBody)
	if len(parentVaultsBody.Vaults) != 2 {
		t.Fatalf("parent /vaults (false) expected 2 vaults, got %d", len(parentVaultsBody.Vaults))
	}

	// Verify parent transactions exclude admin internal/personal ops, keep shared transfers with counterparty name
	foundShared := false
	for _, tx := range parentDash.Transactions {
		if tx.TxHash == "TX_ADMIN_EMIT" || tx.TxHash == "TX_ADMIN_EXP" {
			t.Fatalf("parent (false) must not see admin internal/personal tx %s", tx.TxHash)
		}
		if tx.TxHash == "TX_ADMIN_TO_PARENT" {
			foundShared = true
			if tx.SenderName != "Алексей" {
				t.Fatalf("expected sender_name='Алексей' on shared transfer, got %q", tx.SenderName)
			}
		}
	}
	if !foundShared {
		t.Fatalf("parent (false) must still see shared transfer TX_ADMIN_TO_PARENT")
	}

	// 403 on admin statement, admin report, admin annotation, and settings endpoint
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent querying admin member_id, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?addr="+adminResp.User.WalletAddr, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent querying admin addr, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?iban="+adminRubIBAN, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent querying admin iban, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=relative&member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent querying admin report, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX_ADMIN_EXP/0/annotation", parentLogin.Token, map[string]any{"comment": "nope"}); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent annotating admin expense, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/txs/TX_ADMIN_TO_PARENT/0/annotation", parentLogin.Token, map[string]any{"comment": "на месяц"}); rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for parent annotating shared transfer, got %d body=%s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, h, http.MethodPut, "/api/v1/family/settings", parentLogin.Token, map[string]any{"show_cb_accounts_to_parents": true}); rec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for parent updating settings, got %d", rec.Code)
	}

	// Parent family report excludes admin expense (15000) AND treats parent<->admin transfers as internal (not external)
	recParentRep := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=family", parentLogin.Token, nil)
	if recParentRep.Code != http.StatusOK {
		t.Fatalf("parent family report status=%d body=%s", recParentRep.Code, recParentRep.Body.String())
	}
	var parentRep SpendingReport
	_ = json.Unmarshal(recParentRep.Body.Bytes(), &parentRep)
	if parentRep.TotalUrub != 9000 {
		t.Fatalf("parent family report (false) expected total_urub=9000 (8000+1000), got %d", parentRep.TotalUrub)
	}
	if len(parentRep.Members) != 2 {
		t.Fatalf("parent family report (false) expected 2 members, got %d", len(parentRep.Members))
	}

	// -------------------------------------------------------------------------
	// 3. Admin toggles show_cb_accounts_to_parents: false -> true -> false
	// -------------------------------------------------------------------------
	recSetTrue := doJSONReq(t, h, http.MethodPut, "/api/v1/family/settings", adminResp.Token, map[string]any{
		"show_cb_accounts_to_parents": true,
	})
	if recSetTrue.Code != http.StatusOK {
		t.Fatalf("admin set true status=%d body=%s", recSetTrue.Code, recSetTrue.Body.String())
	}

	recParentDashTrue := doJSONReq(t, h, http.MethodGet, "/api/v1/dashboard", parentLogin.Token, nil)
	var parentDashTrue struct {
		ShowCB         bool               `json:"show_cb_accounts_to_parents"`
		GrandTotalUrub int64              `json:"grand_total_urub"`
		Members        []User             `json:"members"`
		Vaults         []VaultWithPreview `json:"vaults"`
	}
	_ = json.Unmarshal(recParentDashTrue.Body.Bytes(), &parentDashTrue)
	if !parentDashTrue.ShowCB || len(parentDashTrue.Members) != 3 || parentDashTrue.GrandTotalUrub != 605000 || len(parentDashTrue.Vaults) != 3 {
		t.Fatalf("parent (true) expected admin visible: %+v", parentDashTrue)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusOK {
		t.Fatalf("parent (true) expected 200 for admin txs, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=relative&member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusOK {
		t.Fatalf("parent (true) expected 200 for admin report, got %d", rec.Code)
	}
	recParentRepTrue := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=family", parentLogin.Token, nil)
	var parentRepTrue SpendingReport
	_ = json.Unmarshal(recParentRepTrue.Body.Bytes(), &parentRepTrue)
	if parentRepTrue.TotalUrub != 24000 || len(parentRepTrue.Members) != 3 {
		t.Fatalf("parent (true) family report expected total=24000 and 3 members, got total=%d members=%d", parentRepTrue.TotalUrub, len(parentRepTrue.Members))
	}

	// Toggle back to false
	recSetFalse := doJSONReq(t, h, http.MethodPut, "/api/v1/family/settings", adminResp.Token, map[string]any{
		"show_cb_accounts_to_parents": false,
	})
	if recSetFalse.Code != http.StatusOK {
		t.Fatalf("admin set false status=%d body=%s", recSetFalse.Code, recSetFalse.Body.String())
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/txs?member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("parent (false again) expected 403 for admin txs, got %d", rec.Code)
	}
	if rec := doJSONReq(t, h, http.MethodGet, "/api/v1/reports?period=month&slice=relative&member_id="+adminResp.User.ID, parentLogin.Token, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("parent (false again) expected 403 for admin report, got %d", rec.Code)
	}
}
