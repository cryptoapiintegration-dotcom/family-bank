package familyapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cosmossdk.io/math"
	wasmtypes "github.com/CosmWasm/wasmd/x/wasm/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

type ContractConfigView struct {
	Admin                      string `json:"admin"`
	RubDenom                   string `json:"rub_denom"`
	BonusDenom                 string `json:"bonus_denom"`
	UrubPerBonusNum            uint64 `json:"urub_per_bonus_num"`
	BonusDen                   uint64 `json:"bonus_den"`
	MinConvertUbonus           string `json:"min_convert_ubonus"`
	InterestReserveUrub        string `json:"interest_reserve_urub"`
	BonusRedemptionReserveUrub string `json:"bonus_redemption_reserve_urub"`
	BonusEmissionPoolUbonus    string `json:"bonus_emission_pool_ubonus"`
	ClockPulseSeq              uint64 `json:"clock_pulse_seq"`
}

type ContractTask struct {
	TaskID         uint64  `json:"task_id"`
	Title          string  `json:"title"`
	Description    string  `json:"description"`
	RewardUbonus   string  `json:"reward_ubonus"`
	Creator        string  `json:"creator"`
	Assignee       *string `json:"assignee"`
	Status         string  `json:"status"`
	DueTS          *uint64 `json:"due_ts"`
	SubmissionNote *string `json:"submission_note"`
	RejectReason   *string `json:"reject_reason"`
	CreatedTS      uint64  `json:"created_ts"`
	UpdatedTS      uint64  `json:"updated_ts"`
}

type ContractVault struct {
	VaultID              uint64          `json:"vault_id"`
	Owner                string          `json:"owner"`
	Title                string          `json:"title"`
	GoalAmount           *string         `json:"goal_amount"`
	WithdrawalPolicy     json.RawMessage `json:"withdrawal_policy"`
	Principal            string          `json:"principal"`
	AccruedUnpaid        string          `json:"accrued_unpaid"`
	UnfundedInterestUrub string          `json:"unfunded_interest_urub"`
	TotalInterestEarned  string          `json:"total_interest_earned"`
	RateBps              uint32          `json:"rate_bps"`
	LastAccrualTS        uint64          `json:"last_accrual_ts"`
	RemainderNum         string          `json:"remainder_num"`
	AccrualSeq           uint64          `json:"accrual_seq"`
	Closed               bool            `json:"closed"`
}

type VaultPreview struct {
	VaultID              uint64 `json:"vault_id"`
	AsOfUnix             uint64 `json:"as_of_unix"`
	ElapsedSecs          uint64 `json:"elapsed_secs"`
	Principal            string `json:"principal"`
	AccruedUnpaidBefore  string `json:"accrued_unpaid_before"`
	PendingInterest      string `json:"pending_interest"`
	TotalAccruedUnpaid   string `json:"total_accrued_unpaid"`
	UnfundedInterestUrub string `json:"unfunded_interest_urub"`
	TotalWithInterest    string `json:"total_with_interest"`
	NewRemainderNum      string `json:"new_remainder_num"`
}

type MemberWithBalances struct {
	User
	RubBalance   int64 `json:"rub_balance_urub"`
	BonusBalance int64 `json:"bonus_balance_ubonus"`
}

type VaultWithPreview struct {
	ContractVault
	Preview *VaultPreview `json:"preview,omitempty"`
}

func (s *Server) queryContractConfig(ctx context.Context) (*ContractConfigView, error) {
	if s.boot.ContractAddr == "" {
		return &ContractConfigView{
			RubDenom:                   DefaultRubDenom,
			BonusDenom:                 DefaultBonusDenom,
			UrubPerBonusNum:            1000,
			BonusDen:                   1,
			MinConvertUbonus:           "1",
			InterestReserveUrub:        "0",
			BonusRedemptionReserveUrub: "0",
			BonusEmissionPoolUbonus:    "0",
		}, nil
	}
	var out ContractConfigView
	if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{"config": map[string]any{}}, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

func (s *Server) queryTasks(ctx context.Context) ([]ContractTask, error) {
	if s.boot.ContractAddr == "" {
		return []ContractTask{}, nil
	}
	var out struct {
		Tasks []ContractTask `json:"tasks"`
	}
	if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{"tasks": map[string]any{}}, &out); err != nil {
		return nil, err
	}
	if out.Tasks == nil {
		return []ContractTask{}, nil
	}
	return out.Tasks, nil
}

func (s *Server) queryVaultsWithPreview(ctx context.Context) ([]VaultWithPreview, error) {
	if s.boot.ContractAddr == "" {
		return []VaultWithPreview{}, nil
	}
	var out struct {
		Vaults []ContractVault `json:"vaults"`
	}
	if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{"vaults": map[string]any{}}, &out); err != nil {
		return nil, err
	}
	nowUnix := uint64(time.Now().UTC().Unix())
	res := make([]VaultWithPreview, 0, len(out.Vaults))
	for _, v := range out.Vaults {
		var prev VaultPreview
		if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{
			"preview_vault": map[string]any{
				"vault_id":   v.VaultID,
				"as_of_unix": nowUnix,
			},
		}, &prev); err == nil {
			pCopy := prev
			res = append(res, VaultWithPreview{ContractVault: v, Preview: &pCopy})
		} else {
			res = append(res, VaultWithPreview{ContractVault: v})
		}
	}
	return res, nil
}

func (s *Server) listMembersWithBalances(ctx context.Context) ([]MemberWithBalances, int64, error) {
	users, err := s.store.ListUsers(ctx)
	if err != nil {
		return nil, 0, err
	}
	out := make([]MemberWithBalances, 0, len(users))
	var grandTotal int64
	for _, u := range users {
		bals, err := s.chain.Balances(ctx, u.WalletAddr)
		if err != nil {
			return nil, 0, fmt.Errorf("chain balances for %s: %w", u.WalletAddr, err)
		}
		rub := bals[DefaultRubDenom]
		bonus := bals[DefaultBonusDenom]
		grandTotal += rub
		out = append(out, MemberWithBalances{
			User:         u,
			RubBalance:   rub,
			BonusBalance: bonus,
		})
	}
	return out, grandTotal, nil
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)

	members, grandTotal, err := s.listMembersWithBalances(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	st, err := s.chain.Status(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "chain status: "+err.Error())
		return
	}
	totalSupply, err := s.chain.TotalSupply(ctx, DefaultRubDenom)
	if err != nil {
		writeError(w, http.StatusBadGateway, "chain total supply: "+err.Error())
		return
	}
	cfgView, err := s.queryContractConfig(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "contract config: "+err.Error())
		return
	}
	tasks, err := s.queryTasks(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "contract tasks: "+err.Error())
		return
	}
	vaults, err := s.queryVaultsWithPreview(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "contract vaults: "+err.Error())
		return
	}
	txs, err := s.store.ListLedger(ctx, 200)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "list ledger: "+err.Error())
		return
	}
	cats, err := s.store.ListCategories(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "list categories: "+err.Error())
		return
	}
	invites := []Invite{}
	if cur.Role == "admin" {
		invites, err = s.store.ListInvites(ctx)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "list invites: "+err.Error())
			return
		}
	}
	bankName, err := s.store.GetSetting(ctx, "bank_name")
	if err != nil && !errors.Is(err, ErrNotFound) {
		writeError(w, http.StatusInternalServerError, "get bank_name: "+err.Error())
		return
	}
	if bankName == "" {
		bankName = "Семейный банк"
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"user":              cur,
		"bank_name":         bankName,
		"family_timezone":   s.cfg.FamilyTimezone,
		"grand_total_urub":  grandTotal,
		"total_supply_urub": totalSupply,
		"contract_addr":     s.boot.ContractAddr,
		"contract_config":   cfgView,
		"node":              st,
		"members":           members,
		"invites":           invites,
		"categories":        cats,
		"transactions":      txs,
		"tasks":             tasks,
		"vaults":            vaults,
	})
}

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) {
	members, grandTotal, err := s.listMembersWithBalances(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"members":          members,
		"grand_total_urub": grandTotal,
	})
}

func (s *Server) handleCreateMember(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var req struct {
		DisplayName    string `json:"display_name"`
		Relation       string `json:"relation"`
		Role           string `json:"role"`
		Login          string `json:"login"`
		Password       string `json:"password"`
		Pin            string `json:"pin"`
		DailyLimitUrub int64  `json:"daily_limit_urub"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Role != "parent" && req.Role != "child" {
		writeError(w, http.StatusBadRequest, "role must be parent or child")
		return
	}
	if strings.TrimSpace(req.DisplayName) == "" {
		writeError(w, http.StatusBadRequest, "display_name is required")
		return
	}
	if req.Role == "child" && !pinRegexp.MatchString(req.Pin) {
		writeError(w, http.StatusBadRequest, "для ребёнка требуется PIN из 4–6 цифр")
		return
	}
	if req.Role == "parent" && (strings.TrimSpace(req.Login) == "" || len(req.Password) < 6) {
		writeError(w, http.StatusBadRequest, "для родителя требуются логин и пароль (мин. 6 символов)")
		return
	}

	u, err := s.createProvisionedUser(ctx, req.Login, req.DisplayName, req.Relation, req.Role, "", req.Password, req.Pin, req.DailyLimitUrub)
	if err != nil {
		if errors.Is(err, ErrAlreadyExists) {
			writeError(w, http.StatusConflict, "пользователь с таким логином уже существует")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if req.Role == "child" && req.DailyLimitUrub > 0 && s.boot.ContractAddr != "" {
		payload, _ := json.Marshal(map[string]any{
			"set_child_spend_policy": map[string]any{
				"child":            u.WalletAddr,
				"daily_limit_urub": strconv.FormatInt(req.DailyLimitUrub, 10),
			},
		})
		if _, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "set child limit", &wasmtypes.MsgExecuteContract{
			Sender:   s.boot.TreasuryAddr,
			Contract: s.boot.ContractAddr,
			Msg:      payload,
		}); err != nil {
			_ = s.store.UpdateUserDailyLimit(ctx, u.ID, 0)
			writeError(w, http.StatusBadGateway, "не удалось установить дневной лимит в контракте: "+err.Error())
			return
		}
	}

	writeJSON(w, http.StatusCreated, map[string]any{"member": u})
}

func (s *Server) handleListInvites(w http.ResponseWriter, r *http.Request) {
	invites, err := s.store.ListInvites(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": invites})
}

func (s *Server) handleCreateInvite(w http.ResponseWriter, r *http.Request) {
	cur := userFromCtx(r.Context())
	var req struct {
		Role     string `json:"role"`
		TTLHours int    `json:"ttl_hours"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Role != "parent" && req.Role != "child" {
		writeError(w, http.StatusBadRequest, "role must be parent or child")
		return
	}
	if req.TTLHours <= 0 || req.TTLHours > 720 {
		req.TTLHours = 72
	}
	code, err := GenerateInviteCode()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	now := time.Now().UTC().Unix()
	inv := Invite{
		Code:         code,
		Role:         req.Role,
		CreatedBy:    cur.ID,
		ExpiresAtUTC: now + int64(req.TTLHours)*3600,
		CreatedAtUTC: now,
	}
	if err := s.store.CreateInvite(r.Context(), inv); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"invite": inv})
}

func (s *Server) handleResetPin(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Pin string `json:"pin"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !pinRegexp.MatchString(req.Pin) {
		writeError(w, http.StatusBadRequest, "PIN должен состоять из 4–6 цифр")
		return
	}
	hash, err := HashSecret(req.Pin)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if err := s.store.ResetUserPin(r.Context(), id, hash); err != nil {
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "пользователь не найден")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleUpdateDailyLimit(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := r.PathValue("id")
	var req struct {
		DailyLimitUrub int64 `json:"daily_limit_urub"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.DailyLimitUrub < 0 {
		writeError(w, http.StatusBadRequest, "limit must be non-negative")
		return
	}
	u, err := s.store.GetUserByID(ctx, id)
	if err != nil {
		writeError(w, http.StatusNotFound, "пользователь не найден")
		return
	}
	if s.boot.ContractAddr != "" {
		payload, _ := json.Marshal(map[string]any{
			"set_child_spend_policy": map[string]any{
				"child":            u.WalletAddr,
				"daily_limit_urub": strconv.FormatInt(req.DailyLimitUrub, 10),
			},
		})
		if _, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "update daily limit", &wasmtypes.MsgExecuteContract{
			Sender:   s.boot.TreasuryAddr,
			Contract: s.boot.ContractAddr,
			Msg:      payload,
		}); err != nil {
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
	}
	if err := s.store.UpdateUserDailyLimit(ctx, id, req.DailyLimitUrub); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "daily_limit_urub": req.DailyLimitUrub})
}

func (s *Server) handleTreasuryMint(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		AmountUrub int64  `json:"amount_urub"`
		ToAddr     string `json:"to_addr"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUrub <= 0 {
		writeError(w, http.StatusBadRequest, "amount_urub must be positive")
		return
	}
	toAddr := strings.TrimSpace(req.ToAddr)
	if toAddr == "" {
		toAddr = cur.WalletAddr
	}
	msg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, DefaultRubDenom, math.NewInt(req.AmountUrub), toAddr)
	res, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, req.Comment, msg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	if strings.TrimSpace(req.Comment) != "" {
		_, _ = s.store.UpsertAnnotation(ctx, res.TxHash, 0, "emission", strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleTreasuryDistribute(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Transfers []struct {
			ToUserID   string `json:"to_user_id"`
			ToAddr     string `json:"to_addr"`
			AmountUrub int64  `json:"amount_urub"`
		} `json:"transfers"`
		Comment string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(req.Transfers) == 0 {
		writeError(w, http.StatusBadRequest, "transfers list is empty")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	msgs := make([]sdk.Msg, 0, len(req.Transfers))
	for _, t := range req.Transfers {
		if t.AmountUrub <= 0 {
			continue
		}
		dest := strings.TrimSpace(t.ToAddr)
		if dest == "" && t.ToUserID != "" {
			u, uErr := s.store.GetUserByID(ctx, t.ToUserID)
			if uErr != nil {
				writeError(w, http.StatusNotFound, "получатель не найден: "+t.ToUserID)
				return
			}
			dest = u.WalletAddr
		}
		if dest == "" {
			continue
		}
		msgs = append(msgs, &banktypes.MsgSend{
			FromAddress: cur.WalletAddr,
			ToAddress:   dest,
			Amount:      sdk.NewCoins(sdk.NewInt64Coin(DefaultRubDenom, t.AmountUrub)),
		})
	}
	if len(msgs) == 0 {
		writeError(w, http.StatusBadRequest, "no positive transfers specified")
		return
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, req.Comment, msgs...)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	if strings.TrimSpace(req.Comment) != "" {
		_, _ = s.store.UpsertAnnotation(ctx, res.TxHash, 0, "internal", strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleTreasuryFundReserve(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var req struct {
		Kind   string `json:"kind"`
		Amount int64  `json:"amount"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Amount <= 0 {
		writeError(w, http.StatusBadRequest, "amount must be positive")
		return
	}

	var denom string
	var execPayload string
	switch req.Kind {
	case "interest":
		denom = DefaultRubDenom
		execPayload = `{"fund_interest_reserve":{}}`
	case "redemption":
		denom = DefaultRubDenom
		execPayload = `{"fund_redemption_reserve":{}}`
	case "bonus":
		denom = DefaultBonusDenom
		execPayload = `{"fund_bonus_pool":{}}`
	default:
		writeError(w, http.StatusBadRequest, "kind must be interest, redemption, or bonus")
		return
	}

	mintMsg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, denom, math.NewInt(req.Amount), s.boot.TreasuryAddr)
	execMsg := &wasmtypes.MsgExecuteContract{
		Sender:   s.boot.TreasuryAddr,
		Contract: s.boot.ContractAddr,
		Msg:      []byte(execPayload),
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(denom, req.Amount)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "fund reserve "+req.Kind, mintMsg, execMsg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleListTxs(w http.ResponseWriter, r *http.Request) {
	limit := 200
	if l := r.URL.Query().Get("limit"); l != "" {
		if n, err := strconv.Atoi(l); err == nil && n > 0 {
			limit = n
		}
	}
	entries, err := s.store.ListLedger(r.Context(), limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"transactions": entries})
}

func (s *Server) handleTransfer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		ToUserID   string `json:"to_user_id"`
		ToAddr     string `json:"to_addr"`
		AmountUrub int64  `json:"amount_urub"`
		Comment    string `json:"comment"`
		CategoryID string `json:"category_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUrub <= 0 {
		writeError(w, http.StatusBadRequest, "сумма перевода должна быть больше 0")
		return
	}
	dest := strings.TrimSpace(req.ToAddr)
	if dest == "" && req.ToUserID != "" {
		u, err := s.store.GetUserByID(ctx, req.ToUserID)
		if err != nil {
			writeError(w, http.StatusNotFound, "получатель не найден")
			return
		}
		dest = u.WalletAddr
	}
	if dest == "" || dest == cur.WalletAddr {
		writeError(w, http.StatusBadRequest, "укажите корректного получателя")
		return
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	msg := &banktypes.MsgSend{
		FromAddress: cur.WalletAddr,
		ToAddress:   dest,
		Amount:      sdk.NewCoins(sdk.NewInt64Coin(DefaultRubDenom, req.AmountUrub)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, req.Comment, msg)
	if err != nil {
		writeError(w, http.StatusBadRequest, "перевод отклонён узлом: "+err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	catID := strings.TrimSpace(req.CategoryID)
	if catID == "" {
		catID = "internal"
	}
	_, _ = s.store.UpsertAnnotation(ctx, res.TxHash, 0, catID, strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleExpense(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		AmountUrub int64  `json:"amount_urub"`
		Title      string `json:"title"`
		CategoryID string `json:"category_id"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUrub <= 0 {
		writeError(w, http.StatusBadRequest, "сумма траты должна быть больше 0")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	memo := strings.TrimSpace(req.Title)
	if memo == "" {
		memo = strings.TrimSpace(req.Comment)
	}
	payload, _ := json.Marshal(map[string]any{
		"record_expense": map[string]any{
			"memo": memo,
		},
	})
	msg := &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultRubDenom, req.AmountUrub)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, memo, msg)
	if err != nil {
		writeError(w, http.StatusBadRequest, "трата отклонена: "+err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	comment := strings.TrimSpace(req.Comment)
	if comment == "" {
		comment = memo
	}
	catID := strings.TrimSpace(req.CategoryID)
	if catID == "" {
		catID = "other"
	}
	_, _ = s.store.UpsertAnnotation(ctx, res.TxHash, 0, catID, comment, "[]", cur.WalletAddr, 0)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleUpsertAnnotation(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	txHash := r.PathValue("tx_hash")
	msgIdx, err := strconv.Atoi(r.PathValue("msg_index"))
	if err != nil || msgIdx < 0 {
		writeError(w, http.StatusBadRequest, "invalid msg_index")
		return
	}
	var req struct {
		CategoryID      string `json:"category_id"`
		Comment         string `json:"comment"`
		TagsJSON        string `json:"tags_json"`
		ExpectedVersion int64  `json:"expected_version"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ann, err := s.store.UpsertAnnotation(ctx, txHash, msgIdx, req.CategoryID, req.Comment, req.TagsJSON, cur.WalletAddr, req.ExpectedVersion)
	if errors.Is(err, ErrVersionConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":   "конфликт версий: комментарий был обновлён другим участником",
			"current": ann,
		})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"annotation": ann})
}

func (s *Server) handleListCategories(w http.ResponseWriter, r *http.Request) {
	cats, err := s.store.ListCategories(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"categories": cats})
}

func (s *Server) handleCreateCategory(w http.ResponseWriter, r *http.Request) {
	var c Category
	if err := decodeJSON(r, &c); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(c.CategoryID) == "" || strings.TrimSpace(c.Title) == "" {
		writeError(w, http.StatusBadRequest, "category_id and title are required")
		return
	}
	if c.Kind == "" {
		c.Kind = "expense"
	}
	if c.Color == "" {
		c.Color = "#64748b"
	}
	if err := s.store.UpsertCategory(r.Context(), c); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"category": c})
}

func (s *Server) handleReports(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	period := r.URL.Query().Get("period")
	slice := r.URL.Query().Get("slice")
	memberID := r.URL.Query().Get("member_id")

	targetAddr := cur.WalletAddr
	if slice == "relative" && memberID != "" {
		u, err := s.store.GetUserByID(ctx, memberID)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				writeError(w, http.StatusNotFound, "участник семьи не найден")
				return
			}
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		targetAddr = u.WalletAddr
	}
	rep, err := s.store.BuildReport(ctx, period, slice, targetAddr, time.Now().UTC(), s.cfg.Location())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (s *Server) handleListTasks(w http.ResponseWriter, r *http.Request) {
	tasks, err := s.queryTasks(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": tasks})
}

func (s *Server) handleCreateTask(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Title        string `json:"title"`
		Description  string `json:"description"`
		RewardUbonus int64  `json:"reward_ubonus"`
		AssigneeID   string `json:"assignee_id"`
		AssigneeAddr string `json:"assignee_addr"`
		DueTS        *int64 `json:"due_ts"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Title) == "" || req.RewardUbonus <= 0 {
		writeError(w, http.StatusBadRequest, "title and positive reward_ubonus required")
		return
	}
	var assignee any
	if strings.TrimSpace(req.AssigneeAddr) != "" {
		assignee = strings.TrimSpace(req.AssigneeAddr)
	} else if req.AssigneeID != "" {
		if u, err := s.store.GetUserByID(ctx, req.AssigneeID); err == nil {
			assignee = u.WalletAddr
		}
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"create_task": map[string]any{
			"title":         strings.TrimSpace(req.Title),
			"description":   strings.TrimSpace(req.Description),
			"reward_ubonus": strconv.FormatInt(req.RewardUbonus, 10),
			"assignee":      assignee,
			"due_ts":        req.DueTS,
		},
	})
	res, err := s.chain.BroadcastMsgs(ctx, priv, "create task", &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	taskID, _ := extractEventUint64(res.Events, "wasm-task_created", "task_id")
	writeJSON(w, http.StatusCreated, map[string]any{"tx_hash": res.TxHash, "task_id": taskID})
}

func (s *Server) handleClaimTask(w http.ResponseWriter, r *http.Request) {
	s.execTaskAction(w, r, "claim_task", nil)
}

func (s *Server) handleSubmitTask(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Note string `json:"note"`
	}
	_ = decodeJSON(r, &req)
	extra := map[string]any{}
	if strings.TrimSpace(req.Note) != "" {
		extra["note"] = strings.TrimSpace(req.Note)
	}
	s.execTaskAction(w, r, "submit_task", extra)
}

func (s *Server) handleApproveTask(w http.ResponseWriter, r *http.Request) {
	s.execTaskAction(w, r, "approve_task", nil)
}

func (s *Server) handleRejectTask(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Reason string `json:"reason"`
	}
	_ = decodeJSON(r, &req)
	extra := map[string]any{}
	if strings.TrimSpace(req.Reason) != "" {
		extra["reason"] = strings.TrimSpace(req.Reason)
	}
	s.execTaskAction(w, r, "reject_task", extra)
}

func (s *Server) handleCancelTask(w http.ResponseWriter, r *http.Request) {
	s.execTaskAction(w, r, "cancel_task", nil)
}

func (s *Server) execTaskAction(w http.ResponseWriter, r *http.Request, action string, extra map[string]any) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	taskID, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid task id")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	body := map[string]any{"task_id": taskID}
	for k, v := range extra {
		body[k] = v
	}
	payload, _ := json.Marshal(map[string]any{action: body})
	res, err := s.chain.BroadcastMsgs(ctx, priv, action, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleConvertBonus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		AmountUbonus       int64   `json:"amount_ubonus"`
		AutoDepositVaultID *uint64 `json:"auto_deposit_vault_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUbonus <= 0 {
		writeError(w, http.StatusBadRequest, "amount_ubonus must be positive")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	var minBlockTime *uint64
	if req.AutoDepositVaultID != nil {
		if err := s.chain.EnsureFreshClock(ctx, s.boot.ContractAddr, s.boot.TreasuryPriv); err != nil {
			writeError(w, http.StatusBadGateway, "clock sync failed: "+err.Error())
			return
		}
		mbt := uint64(time.Now().UTC().Add(-60 * time.Second).Unix())
		minBlockTime = &mbt
	}
	payload, _ := json.Marshal(map[string]any{
		"convert_bonus": map[string]any{
			"auto_deposit_vault_id": req.AutoDepositVaultID,
			"min_block_time":        minBlockTime,
		},
	})
	res, err := s.chain.BroadcastMsgs(ctx, priv, "convert bonus", &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultBonusDenom, req.AmountUbonus)),
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleListVaults(w http.ResponseWriter, r *http.Request) {
	vaults, err := s.queryVaultsWithPreview(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"vaults": vaults})
}

func (s *Server) handleCreateVault(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		OwnerID        string `json:"owner_id"`
		OwnerAddr      string `json:"owner_addr"`
		Title          string `json:"title"`
		GoalAmountUrub *int64 `json:"goal_amount_urub"`
		RateBps        uint32 `json:"rate_bps"`
		Policy         string `json:"policy"`
		UnlockTS       uint64 `json:"unlock_ts"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		writeError(w, http.StatusBadRequest, "title is required")
		return
	}
	ownerAddr := strings.TrimSpace(req.OwnerAddr)
	if ownerAddr == "" && req.OwnerID != "" {
		if u, err := s.store.GetUserByID(ctx, req.OwnerID); err == nil {
			ownerAddr = u.WalletAddr
		}
	}
	if ownerAddr == "" {
		ownerAddr = cur.WalletAddr
	}

	var goalStr *string
	if req.GoalAmountUrub != nil && *req.GoalAmountUrub > 0 {
		sVal := strconv.FormatInt(*req.GoalAmountUrub, 10)
		goalStr = &sVal
	}

	var policyObj any = map[string]any{"flexible": map[string]any{}}
	if req.Policy == "goal_locked" && req.GoalAmountUrub != nil && *req.GoalAmountUrub > 0 {
		policyObj = map[string]any{
			"goal_locked": map[string]any{
				"target_urub": strconv.FormatInt(*req.GoalAmountUrub, 10),
				"unlock_ts":   req.UnlockTS,
			},
		}
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"create_vault": map[string]any{
			"owner":             ownerAddr,
			"title":             strings.TrimSpace(req.Title),
			"goal_amount":       goalStr,
			"rate_bps":          req.RateBps,
			"withdrawal_policy": policyObj,
		},
	})
	res, err := s.chain.BroadcastMsgs(ctx, priv, "create vault", &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	vid, _ := extractEventUint64(res.Events, "wasm-vault_created", "vault_id")
	writeJSON(w, http.StatusCreated, map[string]any{"tx_hash": res.TxHash, "vault_id": vid})
}

func (s *Server) handleDepositVault(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	vid, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid vault id")
		return
	}
	var req struct {
		AmountUrub int64 `json:"amount_urub"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUrub <= 0 {
		writeError(w, http.StatusBadRequest, "amount_urub must be positive")
		return
	}
	if err := s.chain.EnsureFreshClock(ctx, s.boot.ContractAddr, s.boot.TreasuryPriv); err != nil {
		writeError(w, http.StatusBadGateway, "clock sync failed: "+err.Error())
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	mbt := uint64(time.Now().UTC().Add(-60 * time.Second).Unix())
	payload, _ := json.Marshal(map[string]any{
		"deposit_to_vault": map[string]any{
			"vault_id":       vid,
			"min_block_time": mbt,
		},
	})
	res, err := s.chain.BroadcastMsgs(ctx, priv, fmt.Sprintf("deposit vault #%d", vid), &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultRubDenom, req.AmountUrub)),
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleAccrueVault(w http.ResponseWriter, r *http.Request) {
	s.execVaultClockAction(w, r, "accrue_vault", nil)
}

func (s *Server) handleClaimInterest(w http.ResponseWriter, r *http.Request) {
	s.execVaultClockAction(w, r, "claim_interest", nil)
}

func (s *Server) handleCapitalizeInterest(w http.ResponseWriter, r *http.Request) {
	s.execVaultClockAction(w, r, "capitalize_interest", nil)
}

func (s *Server) handleWithdrawVault(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AmountUrub int64 `json:"amount_urub"`
	}
	if err := decodeJSON(r, &req); err != nil || req.AmountUrub <= 0 {
		writeError(w, http.StatusBadRequest, "positive amount_urub required")
		return
	}
	s.execVaultClockAction(w, r, "withdraw_from_vault", map[string]any{
		"amount": strconv.FormatInt(req.AmountUrub, 10),
	})
}

func (s *Server) handleApproveEarlyWithdrawal(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	vid, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid vault id")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"approve_early_withdrawal": map[string]any{"vault_id": vid},
	})
	res, err := s.chain.BroadcastMsgs(ctx, priv, "approve early withdrawal", &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash})
}

func (s *Server) handleUpdateVaultRate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RateBps uint32 `json:"rate_bps"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	s.execVaultClockAction(w, r, "update_vault_rate", map[string]any{
		"rate_bps": req.RateBps,
	})
}

func (s *Server) execVaultClockAction(w http.ResponseWriter, r *http.Request, action string, extra map[string]any) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	vid, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid vault id")
		return
	}
	if err := s.chain.EnsureFreshClock(ctx, s.boot.ContractAddr, s.boot.TreasuryPriv); err != nil {
		writeError(w, http.StatusBadGateway, "clock sync failed: "+err.Error())
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	mbt := uint64(time.Now().UTC().Add(-60 * time.Second).Unix())
	body := map[string]any{
		"vault_id":       vid,
		"min_block_time": mbt,
	}
	for k, v := range extra {
		body[k] = v
	}
	payload, _ := json.Marshal(map[string]any{action: body})
	res, err := s.chain.BroadcastMsgs(ctx, priv, action, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleTouchClock(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if err := s.chain.EnsureFreshClock(ctx, s.boot.ContractAddr, s.boot.TreasuryPriv); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	st, err := s.chain.Status(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"latest_block_height": st.LatestBlockHeight,
		"latest_block_time":   st.LatestBlockTime.Format(time.RFC3339),
	})
}
