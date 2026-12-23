package familyapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"cosmossdk.io/math"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	"github.com/google/uuid"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

const (
	sessionCookieName = "fb_session"
	maxPinAttempts    = 5
	pinLockDuration   = 5 * time.Minute
)

var pinRegexp = regexp.MustCompile(`^[0-9]{4,6}$`)

type Server struct {
	cfg       Config
	store     *Store
	chain     ChainClient
	indexer   *Indexer
	boot      *BootstrapState
	masterKey []byte
	http      *http.Client
	mux       *http.ServeMux
}

func NewServer(cfg Config, store *Store, chain ChainClient, indexer *Indexer, boot *BootstrapState, masterKey []byte) *Server {
	s := &Server{
		cfg:       cfg,
		store:     store,
		chain:     chain,
		indexer:   indexer,
		boot:      boot,
		masterKey: masterKey,
		http:      &http.Client{Timeout: 15 * time.Second},
		mux:       http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

func (s *Server) Handler() http.Handler {
	return s.mux
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("GET /api/v1/health", s.handleHealth)
	s.mux.HandleFunc("GET /api/v1/auth/status", s.handleAuthStatus)
	s.mux.HandleFunc("POST /api/v1/auth/setup", s.handleAuthSetup)
	s.mux.HandleFunc("POST /api/v1/auth/login", s.handleAuthLogin)
	s.mux.HandleFunc("POST /api/v1/auth/kid-login", s.handleAuthKidLogin)
	s.mux.HandleFunc("POST /api/v1/auth/invite-register", s.handleAuthInviteRegister)
	s.mux.HandleFunc("GET /api/v1/auth/google/start", s.handleGoogleStart)
	s.mux.HandleFunc("GET /api/v1/auth/google/callback", s.handleGoogleCallback)
	s.mux.HandleFunc("POST /api/v1/auth/logout", s.handleAuthLogout)

	s.mux.HandleFunc("GET /api/v1/dashboard", s.requireAuth(s.handleDashboard))

	s.mux.HandleFunc("GET /api/v1/family/members", s.requireAuth(s.handleListMembers))
	s.mux.HandleFunc("POST /api/v1/family/members", s.requireAdmin(s.handleCreateMember))
	s.mux.HandleFunc("GET /api/v1/family/settings", s.requireAdmin(s.handleGetFamilySettings))
	s.mux.HandleFunc("PUT /api/v1/family/settings", s.requireAdmin(s.handleUpdateFamilySettings))
	s.mux.HandleFunc("GET /api/v1/family/invites", s.requireAdmin(s.handleListInvites))
	s.mux.HandleFunc("POST /api/v1/family/invites", s.requireAdmin(s.handleCreateInvite))
	s.mux.HandleFunc("POST /api/v1/family/members/{id}/reset-pin", s.requireAdmin(s.handleResetPin))
	s.mux.HandleFunc("PUT /api/v1/family/members/{id}/limit", s.requireAdmin(s.handleUpdateDailyLimit))

	s.mux.HandleFunc("GET /api/v1/treasury/currencies", s.requireAuth(s.handleListCurrencies))
	s.mux.HandleFunc("POST /api/v1/treasury/currencies", s.requireAdmin(s.handleCreateCurrency))
	s.mux.HandleFunc("POST /api/v1/treasury/mint", s.requireAdmin(s.handleTreasuryMint))
	s.mux.HandleFunc("POST /api/v1/treasury/burn", s.requireAdmin(s.handleTreasuryBurn))
	s.mux.HandleFunc("POST /api/v1/treasury/distribute", s.requireAdmin(s.handleTreasuryDistribute))
	s.mux.HandleFunc("POST /api/v1/treasury/fund-reserve", s.requireAdmin(s.handleTreasuryFundReserve))

	s.mux.HandleFunc("GET /api/v1/iban/resolve", s.requireAuth(s.handleResolveIBAN))
	s.mux.HandleFunc("GET /api/v1/address/resolve", s.handleResolveAddress)

	s.mux.HandleFunc("GET /api/v1/txs", s.requireAuth(s.handleListTxs))
	s.mux.HandleFunc("POST /api/v1/txs/transfer", s.requireAuth(s.handleTransfer))
	s.mux.HandleFunc("POST /api/v1/txs/expense", s.requireAuth(s.handleExpense))
	s.mux.HandleFunc("PUT /api/v1/txs/{tx_hash}/{msg_index}/annotation", s.requireAuth(s.handleUpsertAnnotation))
	s.mux.HandleFunc("PUT /api/v1/txs/{tx_hash}/{msg_index}/{event_index}/annotation", s.requireAuth(s.handleUpsertAnnotation))
	s.mux.HandleFunc("GET /api/v1/pay/resolve", s.requireAuth(s.handlePayResolve))
	s.mux.HandleFunc("GET /api/v1/categories", s.requireAuth(s.handleListCategories))
	s.mux.HandleFunc("POST /api/v1/categories", s.requireParent(s.handleCreateCategory))
	s.mux.HandleFunc("GET /api/v1/reports", s.requireAuth(s.handleReports))

	s.mux.HandleFunc("GET /api/v1/tasks", s.requireAuth(s.handleListTasks))
	s.mux.HandleFunc("POST /api/v1/tasks", s.requireParent(s.handleCreateTask))
	s.mux.HandleFunc("POST /api/v1/tasks/{id}/claim", s.requireAuth(s.handleClaimTask))
	s.mux.HandleFunc("POST /api/v1/tasks/{id}/submit", s.requireAuth(s.handleSubmitTask))
	s.mux.HandleFunc("POST /api/v1/tasks/{id}/approve", s.requireParent(s.handleApproveTask))
	s.mux.HandleFunc("POST /api/v1/tasks/{id}/reject", s.requireParent(s.handleRejectTask))
	s.mux.HandleFunc("POST /api/v1/tasks/{id}/cancel", s.requireParent(s.handleCancelTask))
	s.mux.HandleFunc("POST /api/v1/bonuses/award", s.requireParent(s.handleAwardBonus))
	s.mux.HandleFunc("PUT /api/v1/bonuses/rate", s.requireParent(s.handleUpdateBonusRate))
	s.mux.HandleFunc("POST /api/v1/bonuses/convert", s.requireAuth(s.handleConvertBonus))

	s.mux.HandleFunc("GET /api/v1/vaults", s.requireAuth(s.handleListVaults))
	s.mux.HandleFunc("POST /api/v1/vaults", s.requireAuth(s.handleCreateVault))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/deposit", s.requireAuth(s.handleDepositVault))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/accrue", s.requireAuth(s.handleAccrueVault))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/claim", s.requireAuth(s.handleClaimInterest))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/capitalize", s.requireAuth(s.handleCapitalizeInterest))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/withdraw", s.requireAuth(s.handleWithdrawVault))
	s.mux.HandleFunc("POST /api/v1/vaults/{id}/approve-early", s.requireParent(s.handleApproveEarlyWithdrawal))
	s.mux.HandleFunc("PUT /api/v1/vaults/{id}/rate", s.requireParent(s.handleUpdateVaultRate))

	s.mux.HandleFunc("POST /api/v1/clock/touch", s.requireAuth(s.handleTouchClock))

	s.mux.HandleFunc("GET /", s.handleStatic)
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		writeError(w, http.StatusNotFound, "api endpoint not found")
		return
	}
	if s.cfg.WebDir == "" {
		writeError(w, http.StatusNotFound, "web dir not configured")
		return
	}
	clean := filepath.Clean(r.URL.Path)
	if clean == "/" || clean == "." {
		clean = "/index.html"
	}
	target := filepath.Join(s.cfg.WebDir, strings.TrimPrefix(clean, "/"))
	rel, err := filepath.Rel(s.cfg.WebDir, target)
	if err != nil || strings.HasPrefix(rel, "..") {
		writeError(w, http.StatusForbidden, "forbidden path")
		return
	}
	if st, err := os.Stat(target); err != nil || st.IsDir() {
		target = filepath.Join(s.cfg.WebDir, "index.html")
	}
	http.ServeFile(w, r, target)
}

type ctxKeyUser struct{}

func userFromCtx(ctx context.Context) *User {
	u, _ := ctx.Value(ctxKeyUser{}).(*User)
	return u
}

func (s *Server) extractSessionToken(r *http.Request) string {
	if c, err := r.Cookie(sessionCookieName); err == nil && c.Value != "" {
		return c.Value
	}
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if strings.HasPrefix(strings.ToLower(authz), "bearer ") {
		return strings.TrimSpace(authz[7:])
	}
	return ""
}

func (s *Server) currentUser(r *http.Request) *User {
	tok := s.extractSessionToken(r)
	if tok == "" {
		return nil
	}
	u, err := s.store.GetUserBySession(r.Context(), HashToken(tok), time.Now().UTC().Unix())
	if err != nil {
		return nil
	}
	return u
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u := s.currentUser(r)
		if u == nil {
			writeError(w, http.StatusUnauthorized, "authentication required")
			return
		}
		ctx := context.WithValue(r.Context(), ctxKeyUser{}, u)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		u := userFromCtx(r.Context())
		if u == nil || u.Role != "admin" {
			writeError(w, http.StatusForbidden, "admin role required")
			return
		}
		next(w, r)
	})
}

func (s *Server) requireParent(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		u := userFromCtx(r.Context())
		if u == nil || (u.Role != "admin" && u.Role != "parent") {
			writeError(w, http.StatusForbidden, "parent or admin role required")
			return
		}
		next(w, r)
	})
}

func (s *Server) issueSession(ctx context.Context, w http.ResponseWriter, userID string) (string, error) {
	rawTok, err := RandomToken(32)
	if err != nil {
		return "", err
	}
	exp := time.Now().UTC().Add(s.cfg.SessionTTL)
	if err := s.store.CreateSession(ctx, HashToken(rawTok), userID, exp.Unix()); err != nil {
		return "", err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    rawTok,
		Path:     "/",
		Expires:  exp,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   s.cfg.CookieSecure,
	})
	return rawTok, nil
}

func (s *Server) decryptUserKey(u *User) (*secp256k1.PrivKey, error) {
	raw, err := DecryptKey(s.masterKey, u.WalletEncKey, u.WalletEncNonce)
	if err != nil {
		return nil, fmt.Errorf("decrypt wallet key: %w", err)
	}
	if len(raw) != 32 {
		return nil, errors.New("invalid decrypted key length")
	}
	return &secp256k1.PrivKey{Key: raw}, nil
}

func (s *Server) createProvisionedUser(
	ctx context.Context,
	login, displayName, relation, role, googleSub, password, pin string,
	dailyLimitUrub int64,
) (*User, error) {
	priv, addr, err := GenerateWallet()
	if err != nil {
		return nil, err
	}
	encKey, nonce, err := EncryptKey(s.masterKey, priv.Key)
	if err != nil {
		return nil, err
	}

	var pwHash, pinHash string
	if password != "" {
		pwHash, err = HashSecret(password)
		if err != nil {
			return nil, err
		}
	}
	if pin != "" {
		if !pinRegexp.MatchString(pin) {
			return nil, errors.New("PIN must be 4 to 6 digits")
		}
		pinHash, err = HashSecret(pin)
		if err != nil {
			return nil, err
		}
	}

	accent := "#2563eb"
	if role == "admin" {
		accent = "#d97706"
	} else if role == "child" {
		accent = "#059669"
	}
	initials := makeInitials(displayName)
	now := time.Now().UTC().Unix()

	u := &User{
		ID:             uuid.NewString(),
		Login:          strings.ToLower(strings.TrimSpace(login)),
		DisplayName:    strings.TrimSpace(displayName),
		Relation:       strings.TrimSpace(relation),
		Role:           role,
		GoogleSub:      strings.TrimSpace(googleSub),
		PasswordHash:   pwHash,
		PinHash:        pinHash,
		WalletAddr:     addr,
		WalletEncKey:   encKey,
		WalletEncNonce: nonce,
		AvatarKey:      initials,
		AccentColor:    accent,
		DailyLimitUrub: dailyLimitUrub,
		HasPassword:    pwHash != "",
		HasPin:         pinHash != "",
		HasGoogle:      googleSub != "",
		CreatedAtUTC:   now,
		UpdatedAtUTC:   now,
	}

	if err := ActivateAndRegisterWallet(ctx, s.chain, s.boot, addr, role); err != nil {
		return nil, fmt.Errorf("activate on-chain wallet: %w", err)
	}
	if err := s.store.CreateUser(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

func makeInitials(name string) string {
	parts := strings.Fields(strings.TrimSpace(name))
	if len(parts) == 0 {
		return "СБ"
	}
	r1 := []rune(parts[0])
	if len(parts) == 1 {
		if len(r1) >= 2 {
			return strings.ToUpper(string(r1[:2]))
		}
		return strings.ToUpper(string(r1))
	}
	r2 := []rune(parts[1])
	return strings.ToUpper(string(r1[:1]) + string(r2[:1]))
}

func (s *Server) addressPrefix() string {
	if s.cfg.AddressPrefix != "" {
		return s.cfg.AddressPrefix
	}
	return ActiveAddressPrefix()
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	st, err := s.chain.Status(r.Context())
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"status":         "degraded",
			"address_prefix": s.addressPrefix(),
			"error":          err.Error(),
		})
		return
	}
	cursor, _ := s.store.GetSyncCursor(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"status":              "ok",
		"chain_id":            st.ChainID,
		"address_prefix":      s.addressPrefix(),
		"latest_block_height": st.LatestBlockHeight,
		"latest_block_time":   st.LatestBlockTime.Format(time.RFC3339),
		"catching_up":         st.CatchingUp,
		"indexed_height":      cursor.LastIndexedHeight,
		"contract_addr":       s.boot.ContractAddr,
		"google_enabled":      s.cfg.GoogleEnabled(),
	})
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	count, err := s.store.CountUsers(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	bankName, _ := s.store.GetSetting(ctx, "bank_name")
	if bankName == "" {
		bankName = "Семейный банк"
	}
	users, _ := s.store.ListUsers(ctx)
	type kidProfile struct {
		ID          string `json:"id"`
		DisplayName string `json:"display_name"`
		AvatarKey   string `json:"avatar_key"`
		AccentColor string `json:"accent_color"`
		HasPin      bool   `json:"has_pin"`
		LockedUntil int64  `json:"locked_until_utc,omitempty"`
	}
	kids := make([]kidProfile, 0)
	for _, u := range users {
		if u.Role == "child" {
			kids = append(kids, kidProfile{
				ID:          u.ID,
				DisplayName: u.DisplayName,
				AvatarKey:   u.AvatarKey,
				AccentColor: u.AccentColor,
				HasPin:      u.HasPin,
				LockedUntil: u.PinLockedUntilUTC,
			})
		}
	}
	cur := s.currentUser(r)
	writeJSON(w, http.StatusOK, map[string]any{
		"initialized":    count > 0,
		"google_enabled": s.cfg.GoogleEnabled(),
		"address_prefix": s.addressPrefix(),
		"bank_name":      bankName,
		"kids":           kids,
		"user":           cur,
	})
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	count, err := s.store.CountUsers(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if count > 0 {
		writeError(w, http.StatusConflict, "server is already initialized")
		return
	}

	var req struct {
		BankName        string `json:"bank_name"`
		DisplayName     string `json:"display_name"`
		Login           string `json:"login"`
		Password        string `json:"password"`
		InitialMintUrub int64  `json:"initial_mint_urub"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.DisplayName) == "" || strings.TrimSpace(req.Login) == "" || len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "display_name, login, and password (min 6 chars) are required")
		return
	}
	if strings.TrimSpace(req.BankName) != "" {
		_ = s.store.SetSetting(ctx, "bank_name", strings.TrimSpace(req.BankName))
	}

	u, err := s.createProvisionedUser(ctx, req.Login, req.DisplayName, "Центробанк", "admin", "", req.Password, "", 0)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if req.InitialMintUrub > 0 {
		if err := ensureCurrencyToken(ctx, s.chain, s.boot.TreasuryPriv, s.boot.TreasuryAddr, DefaultRubDenom); err != nil {
			writeError(w, http.StatusBadGateway, "admin created, but failed to initialize urub token: "+err.Error())
			return
		}
		mintMsg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, DefaultRubDenom, math.NewInt(req.InitialMintUrub), u.WalletAddr)
		if _, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "Стартовая эмиссия казны", mintMsg); err != nil {
			writeError(w, http.StatusBadGateway, "admin created, but initial mint failed: "+err.Error())
			return
		}
		if err := s.indexer.SyncOnce(ctx); err != nil {
			log.Printf("setup: indexer sync warning: %v", err)
		}
	}

	tok, err := s.issueSession(ctx, w, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":  u,
		"token": tok,
	})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Login    string `json:"login"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.store.GetUserByLogin(r.Context(), req.Login)
	if err != nil || !VerifySecret(u.PasswordHash, req.Password) {
		writeError(w, http.StatusUnauthorized, "неверный логин или пароль")
		return
	}
	tok, err := s.issueSession(r.Context(), w, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":  u,
		"token": tok,
	})
}

func (s *Server) handleAuthKidLogin(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var req struct {
		UserID string `json:"user_id"`
		Pin    string `json:"pin"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.store.GetUserByID(ctx, req.UserID)
	if err != nil || u.Role != "child" {
		writeError(w, http.StatusUnauthorized, "детский профиль не найден")
		return
	}

	now := time.Now().UTC().Unix()
	if u.PinLockedUntilUTC > now {
		retryAfter := u.PinLockedUntilUTC - now
		writeJSON(w, http.StatusTooManyRequests, map[string]any{
			"error":           fmt.Sprintf("Вход по PIN временно заблокирован. Повторите через %d сек. или попросите родителя сбросить PIN.", retryAfter),
			"retry_after_sec": retryAfter,
		})
		return
	}

	if !VerifySecret(u.PinHash, req.Pin) {
		attempts := u.PinFailedAttempts + 1
		var lockUntil int64
		if attempts >= maxPinAttempts {
			lockUntil = time.Now().UTC().Add(pinLockDuration).Unix()
		}
		_ = s.store.UpdateUserPinState(ctx, u.ID, attempts, lockUntil)
		if lockUntil > 0 {
			writeJSON(w, http.StatusTooManyRequests, map[string]any{
				"error":           "Превышен лимит попыток PIN. Вход заблокирован на 5 минут.",
				"retry_after_sec": int64(pinLockDuration.Seconds()),
			})
			return
		}
		left := maxPinAttempts - attempts
		writeJSON(w, http.StatusUnauthorized, map[string]any{
			"error":              fmt.Sprintf("Неверный PIN. Осталось попыток: %d", left),
			"remaining_attempts": left,
		})
		return
	}

	if u.PinFailedAttempts > 0 || u.PinLockedUntilUTC > 0 {
		_ = s.store.UpdateUserPinState(ctx, u.ID, 0, 0)
	}
	tok, err := s.issueSession(ctx, w, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"user":  u,
		"token": tok,
	})
}

func (s *Server) handleAuthInviteRegister(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var req struct {
		Code        string `json:"code"`
		DisplayName string `json:"display_name"`
		Relation    string `json:"relation"`
		Login       string `json:"login"`
		Password    string `json:"password"`
		Pin         string `json:"pin"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	now := time.Now().UTC().Unix()
	if strings.TrimSpace(req.DisplayName) == "" {
		writeError(w, http.StatusBadRequest, "display_name is required")
		return
	}
	invCheck, err := s.store.GetInvite(ctx, req.Code)
	if err != nil {
		writeError(w, http.StatusNotFound, "инвайт-код не найден")
		return
	}
	if invCheck.UsedBy != "" || invCheck.ExpiresAtUTC <= now {
		writeError(w, http.StatusBadRequest, "инвайт-код уже использован или истёк")
		return
	}
	if invCheck.Role == "child" {
		if !pinRegexp.MatchString(req.Pin) {
			writeError(w, http.StatusBadRequest, "для ребёнка требуется PIN из 4–6 цифр")
			return
		}
	} else {
		if strings.TrimSpace(req.Login) == "" || len(req.Password) < 6 {
			writeError(w, http.StatusBadRequest, "для взрослого требуются логин и пароль (минимум 6 символов)")
			return
		}
	}

	reserveToken := "pending:" + uuid.NewString()
	inv, err := s.store.ReserveInvite(ctx, invCheck.Code, reserveToken, now)
	if err != nil {
		writeError(w, http.StatusConflict, "инвайт-код уже был использован или истёк")
		return
	}

	u, err := s.createProvisionedUser(ctx, req.Login, req.DisplayName, req.Relation, inv.Role, "", req.Password, req.Pin, 0)
	if err != nil {
		_ = s.store.ReleaseInviteReservation(ctx, inv.Code, reserveToken)
		if errors.Is(err, ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "пользователь с таким логином уже существует")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.store.FinalizeInviteReservation(ctx, inv.Code, reserveToken, u.ID, now); err != nil {
		writeError(w, http.StatusInternalServerError, "не удалось зафиксировать использование инвайт-кода: "+err.Error())
		return
	}

	tok, err := s.issueSession(ctx, w, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":  u,
		"token": tok,
	})
}

func (s *Server) handleGoogleStart(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.GoogleEnabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"error":          "google_oauth_disabled",
			"google_enabled": false,
			"message":        "Google OAuth не настроен в .env; доступен автономный локальный вход в LAN.",
		})
		return
	}
	purpose := r.URL.Query().Get("purpose")
	if purpose != "setup" && purpose != "invite" {
		purpose = "login"
	}
	inviteCode := strings.TrimSpace(r.URL.Query().Get("invite_code"))

	state, err := RandomToken(24)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	exp := time.Now().UTC().Add(10 * time.Minute).Unix()
	if err := s.store.SaveOAuthState(r.Context(), state, purpose, inviteCode, exp); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	q := url.Values{}
	q.Set("client_id", s.cfg.GoogleClientID)
	q.Set("redirect_uri", s.cfg.GoogleRedirectURL)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	authURL := s.cfg.GoogleAuthURL + "?" + q.Encode()

	if r.URL.Query().Get("format") == "json" {
		writeJSON(w, http.StatusOK, map[string]any{
			"auth_url": authURL,
			"state":    state,
		})
		return
	}
	http.Redirect(w, r, authURL, http.StatusFound)
}

func (s *Server) handleGoogleCallback(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.GoogleEnabled() {
		writeError(w, http.StatusServiceUnavailable, "google oauth disabled")
		return
	}
	ctx := r.Context()
	state := r.URL.Query().Get("state")
	code := r.URL.Query().Get("code")
	if state == "" || code == "" {
		writeError(w, http.StatusBadRequest, "missing state or code")
		return
	}
	now := time.Now().UTC().Unix()
	purpose, inviteCode, err := s.store.ConsumeOAuthState(ctx, state, now)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid or expired oauth state")
		return
	}

	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", s.cfg.GoogleClientID)
	form.Set("client_secret", s.cfg.GoogleClientSecret)
	form.Set("redirect_uri", s.cfg.GoogleRedirectURL)
	form.Set("grant_type", "authorization_code")

	tokenReq, err := http.NewRequestWithContext(ctx, http.MethodPost, s.cfg.GoogleTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	tokenReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	tokenResp, err := s.http.Do(tokenReq)
	if err != nil {
		writeError(w, http.StatusBadGateway, "oauth token exchange failed: "+err.Error())
		return
	}
	defer tokenResp.Body.Close()
	tokenBody, _ := io.ReadAll(io.LimitReader(tokenResp.Body, 1<<20))
	if tokenResp.StatusCode >= 400 {
		writeError(w, http.StatusBadGateway, "oauth token exchange rejected")
		return
	}
	var tokData struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.Unmarshal(tokenBody, &tokData); err != nil || tokData.AccessToken == "" {
		writeError(w, http.StatusBadGateway, "invalid oauth token response")
		return
	}

	uiReq, err := http.NewRequestWithContext(ctx, http.MethodGet, s.cfg.GoogleUserInfoURL, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	uiReq.Header.Set("Authorization", "Bearer "+tokData.AccessToken)
	uiResp, err := s.http.Do(uiReq)
	if err != nil {
		writeError(w, http.StatusBadGateway, "oauth userinfo failed: "+err.Error())
		return
	}
	defer uiResp.Body.Close()
	uiBody, _ := io.ReadAll(io.LimitReader(uiResp.Body, 1<<20))
	if uiResp.StatusCode >= 400 {
		writeError(w, http.StatusBadGateway, "oauth userinfo rejected")
		return
	}
	var ui struct {
		Sub   string `json:"sub"`
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if err := json.Unmarshal(uiBody, &ui); err != nil || ui.Sub == "" {
		writeError(w, http.StatusBadGateway, "invalid userinfo payload")
		return
	}
	displayName := strings.TrimSpace(ui.Name)
	if displayName == "" {
		displayName = strings.Split(ui.Email, "@")[0]
	}

	u, err := s.store.GetUserByGoogleSub(ctx, ui.Sub)
	if errors.Is(err, ErrNotFound) {
		count, cErr := s.store.CountUsers(ctx)
		if cErr != nil {
			writeError(w, http.StatusInternalServerError, cErr.Error())
			return
		}
		if count == 0 {
			u, err = s.createProvisionedUser(ctx, ui.Email, displayName, "Центробанк", "admin", ui.Sub, "", "", 0)
			if err != nil {
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
		} else if purpose == "invite" && inviteCode != "" {
			reserveToken := "pending:" + uuid.NewString()
			inv, iErr := s.store.ReserveInvite(ctx, inviteCode, reserveToken, now)
			if iErr != nil {
				writeError(w, http.StatusBadRequest, "invalid or expired invite code")
				return
			}
			u, err = s.createProvisionedUser(ctx, ui.Email, displayName, "", inv.Role, ui.Sub, "", "", 0)
			if err != nil {
				_ = s.store.ReleaseInviteReservation(ctx, inv.Code, reserveToken)
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			if err := s.store.FinalizeInviteReservation(ctx, inv.Code, reserveToken, u.ID, now); err != nil {
				writeError(w, http.StatusInternalServerError, "failed to finalize invite: "+err.Error())
				return
			}
		} else {
			writeError(w, http.StatusForbidden, "аккаунт Google не привязан к семье; используйте инвайт-код")
			return
		}
	} else if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	tok, err := s.issueSession(ctx, w, u.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if strings.Contains(r.Header.Get("Accept"), "application/json") || r.URL.Query().Get("format") == "json" {
		writeJSON(w, http.StatusOK, map[string]any{
			"user":  u,
			"token": tok,
		})
		return
	}
	http.Redirect(w, r, "/#dashboard", http.StatusFound)
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if tok := s.extractSessionToken(r); tok != "" {
		_ = s.store.DeleteSession(r.Context(), HashToken(tok))
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   s.cfg.CookieSecure,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func decodeJSON(r *http.Request, dst any) error {
	defer r.Body.Close()
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	return nil
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]any{"error": msg})
}
