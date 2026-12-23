package familyapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"cosmossdk.io/math"
	wasmtypes "github.com/CosmWasm/wasmd/x/wasm/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	appparams "github.com/firmachain/firmachain/app/params"
	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

type ContractConfigView struct {
	Admin                      string `json:"admin"`
	AdminHex                   string `json:"admin_hex,omitempty"`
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
	RewardDenom    string  `json:"reward_denom"`
	RewardAmount   string  `json:"reward_amount"`
	RewardUbonus   string  `json:"reward_ubonus"`
	Recurrence     string  `json:"recurrence"`
	Creator          string  `json:"creator"`
	CreatorHex       string  `json:"creator_hex,omitempty"`
	FixedAssignee    *string `json:"fixed_assignee"`
	FixedAssigneeHex string  `json:"fixed_assignee_hex,omitempty"`
	Assignee         *string `json:"assignee"`
	AssigneeHex      string  `json:"assignee_hex,omitempty"`
	Status         string  `json:"status"`
	DueTS          *uint64 `json:"due_ts"`
	SubmissionNote *string `json:"submission_note"`
	RejectReason   *string `json:"reject_reason"`
	CompletedCount uint64  `json:"completed_count"`
	Round          uint64  `json:"round"`
	LastApprovedTS *uint64 `json:"last_approved_ts"`
	CreatedTS      uint64  `json:"created_ts"`
	UpdatedTS      uint64  `json:"updated_ts"`
}

type ContractVault struct {
	VaultID              uint64          `json:"vault_id"`
	Owner                string          `json:"owner"`
	OwnerHex             string          `json:"owner_hex,omitempty"`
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

type CurrencyConversionEntry struct {
	Denom             string `json:"denom"`
	AmountPerBonusNum uint64 `json:"amount_per_bonus_num"`
	BonusDen          uint64 `json:"bonus_den"`
	MinConvertUbonus  string `json:"min_convert_ubonus"`
	RedemptionReserve string `json:"redemption_reserve"`
}

type MemberWithBalances struct {
	User
	RubBalance    int64             `json:"rub_balance_urub"`
	BonusBalance  int64             `json:"bonus_balance_ubonus"`
	Balances      map[string]int64  `json:"balances"`
	IBAN          string            `json:"iban"`
	IBANFormatted string            `json:"iban_formatted"`
	IBANs         map[string]string `json:"ibans"`
}

// MemberRecipientView exposes only transfer recipient requisites for foreign members
// when viewed by a child role (no balances, no daily limits, no auth flags).
type MemberRecipientView struct {
	ID            string            `json:"id"`
	DisplayName   string            `json:"display_name"`
	Relation      string            `json:"relation"`
	Role          string            `json:"role"`
	WalletAddr    string            `json:"wallet_addr"`
	WalletAddrHex string            `json:"wallet_addr_hex"`
	AvatarKey     string            `json:"avatar_key"`
	AccentColor   string            `json:"accent_color"`
	IBAN          string            `json:"iban"`
	IBANFormatted string            `json:"iban_formatted"`
	IBANs         map[string]string `json:"ibans"`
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
	out.AdminHex = appparams.TryBech32ToEIP55(out.Admin)
	return &out, nil
}

func (s *Server) queryCurrencyConversion(ctx context.Context, cfgView *ContractConfigView) ([]CurrencyConversionEntry, error) {
	if s.boot.ContractAddr == "" {
		return []CurrencyConversionEntry{
			{
				Denom:             DefaultRubDenom,
				AmountPerBonusNum: cfgView.UrubPerBonusNum,
				BonusDen:          cfgView.BonusDen,
				MinConvertUbonus:  cfgView.MinConvertUbonus,
				RedemptionReserve: cfgView.BonusRedemptionReserveUrub,
			},
		}, nil
	}
	var out struct {
		Currencies []CurrencyConversionEntry `json:"currencies"`
	}
	if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{"currency_conversion": map[string]any{}}, &out); err != nil {
		return nil, err
	}
	if len(out.Currencies) == 0 && cfgView != nil {
		return []CurrencyConversionEntry{
			{
				Denom:             DefaultRubDenom,
				AmountPerBonusNum: cfgView.UrubPerBonusNum,
				BonusDen:          cfgView.BonusDen,
				MinConvertUbonus:  cfgView.MinConvertUbonus,
				RedemptionReserve: cfgView.BonusRedemptionReserveUrub,
			},
		}, nil
	}
	return out.Currencies, nil
}

func enrichTaskHex(t *ContractTask) {
	if t == nil {
		return
	}
	t.CreatorHex = appparams.TryBech32ToEIP55(t.Creator)
	if t.FixedAssignee != nil {
		t.FixedAssigneeHex = appparams.TryBech32ToEIP55(*t.FixedAssignee)
	}
	if t.Assignee != nil {
		t.AssigneeHex = appparams.TryBech32ToEIP55(*t.Assignee)
	}
}

func (s *Server) normalizeInputAddr(raw string) (string, error) {
	b32, _, _, err := appparams.NormalizeAccountAddressForPrefix(raw, s.addressPrefix())
	return b32, err
}

func (s *Server) queryTask(ctx context.Context, taskID uint64) (*ContractTask, error) {
	if s.boot.ContractAddr == "" {
		return nil, ErrNotFound
	}
	var out ContractTask
	if err := s.chain.SmartQuery(ctx, s.boot.ContractAddr, map[string]any{
		"task": map[string]any{"task_id": taskID},
	}, &out); err != nil {
		return nil, err
	}
	enrichTaskHex(&out)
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
	for i := range out.Tasks {
		enrichTaskHex(&out.Tasks[i])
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
		v.OwnerHex = appparams.TryBech32ToEIP55(v.Owner)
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

func (s *Server) collectActiveDenoms(ctx context.Context, extraBalances []map[string]int64) ([]string, error) {
	tokenDenoms, err := s.chain.ListTokenDenoms(ctx)
	if err != nil {
		return nil, fmt.Errorf("list x/token denoms: %w", err)
	}
	raw := make([]string, 0, len(tokenDenoms)+4)
	raw = append(raw, tokenDenoms...)
	for _, b := range extraBalances {
		for denom, amt := range b {
			if amt != 0 && denom != "" && denom != "ufct" {
				raw = append(raw, denom)
			}
		}
	}
	return normalizeFamilyDenoms(raw), nil
}

func splitUserAddrs(users []User) (adminAddrs map[string]bool, nonAdminAddrs []string, nonAdminSet map[string]bool) {
	adminAddrs = make(map[string]bool)
	nonAdminSet = make(map[string]bool)
	for _, u := range users {
		if u.Role == "admin" {
			adminAddrs[u.WalletAddr] = true
		} else {
			nonAdminAddrs = append(nonAdminAddrs, u.WalletAddr)
			nonAdminSet[u.WalletAddr] = true
		}
	}
	return adminAddrs, nonAdminAddrs, nonAdminSet
}

func sanitizeCurrenciesForRole(role string, tokens []TokenInfo) []TokenInfo {
	out := make([]TokenInfo, len(tokens))
	for i, tok := range tokens {
		tok.OwnerHex = appparams.TryBech32ToEIP55(tok.Owner)
		if role != "admin" {
			tok.TotalSupply = 0
		}
		out[i] = tok
	}
	return out
}

func sanitizeContractConfigForRole(role string, cfg *ContractConfigView, conv []CurrencyConversionEntry) (*ContractConfigView, []CurrencyConversionEntry) {
	if role == "admin" {
		return cfg, conv
	}
	var cfgCopy *ContractConfigView
	if cfg != nil {
		c := *cfg
		c.InterestReserveUrub = "0"
		c.BonusRedemptionReserveUrub = "0"
		c.BonusEmissionPoolUbonus = "0"
		cfgCopy = &c
	}
	convCopy := make([]CurrencyConversionEntry, len(conv))
	for i, e := range conv {
		e.RedemptionReserve = "0"
		convCopy[i] = e
	}
	return cfgCopy, convCopy
}

func filterVaultsForRole(vaults []VaultWithPreview, cur *User, showCB bool, adminAddrs map[string]bool) []VaultWithPreview {
	if cur.Role == "admin" || (cur.Role == "parent" && showCB) {
		return vaults
	}
	filtered := make([]VaultWithPreview, 0, len(vaults))
	for _, v := range vaults {
		if cur.Role == "child" {
			if v.Owner == cur.WalletAddr {
				filtered = append(filtered, v)
			}
		} else if cur.Role == "parent" {
			if !adminAddrs[v.Owner] {
				filtered = append(filtered, v)
			}
		}
	}
	return filtered
}

func (s *Server) listMembersForRole(ctx context.Context, cur *User, showCB bool) ([]any, int64, []User, error) {
	users, err := s.store.ListUsers(ctx)
	if err != nil {
		return nil, 0, nil, err
	}

	balancesByIdx := make(map[int]map[string]int64, len(users))
	var activeBalanceSamples []map[string]int64
	for i, u := range users {
		needBalances := false
		switch cur.Role {
		case "admin":
			needBalances = true
		case "parent":
			needBalances = showCB || u.Role != "admin"
		case "child":
			needBalances = u.ID == cur.ID
		}
		if !needBalances {
			continue
		}
		bals, err := s.chain.Balances(ctx, u.WalletAddr)
		if err != nil {
			return nil, 0, nil, fmt.Errorf("chain balances for %s: %w", u.WalletAddr, err)
		}
		balancesByIdx[i] = bals
		activeBalanceSamples = append(activeBalanceSamples, bals)
	}

	activeDenoms, err := s.collectActiveDenoms(ctx, activeBalanceSamples)
	if err != nil {
		return nil, 0, nil, err
	}

	out := make([]any, 0, len(users))
	var grandTotal int64
	for i, u := range users {
		if cur.Role == "parent" && !showCB && u.Role == "admin" {
			continue
		}
		ibans := make(map[string]string, len(activeDenoms))
		for _, denom := range activeDenoms {
			if derived, dErr := DeriveIBAN(u.WalletAddr, denom); dErr == nil {
				ibans[denom] = derived
			}
		}
		primaryIBAN := ibans[DefaultRubDenom]

		if cur.Role == "child" && u.ID != cur.ID {
			out = append(out, MemberRecipientView{
				ID:            u.ID,
				DisplayName:   u.DisplayName,
				Relation:      u.Relation,
				Role:          u.Role,
				WalletAddr:    u.WalletAddr,
				WalletAddrHex: appparams.TryBech32ToEIP55(u.WalletAddr),
				AvatarKey:     u.AvatarKey,
				AccentColor:   u.AccentColor,
				IBAN:          primaryIBAN,
				IBANFormatted: FormatIBAN(primaryIBAN),
				IBANs:         ibans,
			})
			continue
		}

		bals := balancesByIdx[i]
		rub := bals[DefaultRubDenom]
		bonus := bals[DefaultBonusDenom]
		grandTotal += rub
		filteredBalances := make(map[string]int64, len(activeDenoms))
		for _, denom := range activeDenoms {
			filteredBalances[denom] = bals[denom]
		}
		out = append(out, MemberWithBalances{
			User:          u,
			RubBalance:    rub,
			BonusBalance:  bonus,
			Balances:      filteredBalances,
			IBAN:          primaryIBAN,
			IBANFormatted: FormatIBAN(primaryIBAN),
			IBANs:         ibans,
		})
	}
	return out, grandTotal, users, nil
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)

	showCB, err := s.store.GetShowCBAccountsToParents(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "get show_cb_accounts_to_parents: "+err.Error())
		return
	}

	members, grandTotal, allUsers, err := s.listMembersForRole(ctx, cur, showCB)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	adminAddrs, nonAdminAddrs, _ := splitUserAddrs(allUsers)

	st, err := s.chain.Status(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "chain status: "+err.Error())
		return
	}
	currencies, err := s.chain.ListTokens(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "list currencies: "+err.Error())
		return
	}

	var totalSupply int64
	totalSupplyByDenom := map[string]int64{}
	if cur.Role == "admin" {
		totalSupply, err = s.chain.TotalSupply(ctx, DefaultRubDenom)
		if err != nil {
			writeError(w, http.StatusBadGateway, "chain total supply (urub): "+err.Error())
			return
		}
		usdSupply, err := s.chain.TotalSupply(ctx, DefaultUsdDenom)
		if err != nil {
			writeError(w, http.StatusBadGateway, "chain total supply (uusd): "+err.Error())
			return
		}
		eurSupply, err := s.chain.TotalSupply(ctx, DefaultEurDenom)
		if err != nil {
			writeError(w, http.StatusBadGateway, "chain total supply (ueur): "+err.Error())
			return
		}
		bonusSupply, err := s.chain.TotalSupply(ctx, DefaultBonusDenom)
		if err != nil {
			writeError(w, http.StatusBadGateway, "chain total supply (ubonus): "+err.Error())
			return
		}
		totalSupplyByDenom = map[string]int64{
			DefaultRubDenom:   totalSupply,
			DefaultUsdDenom:   usdSupply,
			DefaultEurDenom:   eurSupply,
			DefaultBonusDenom: bonusSupply,
		}
		for _, c := range currencies {
			dn := strings.ToLower(strings.TrimSpace(c.TokenID))
			if dn == "" || dn == "ufct" {
				continue
			}
			if _, exists := totalSupplyByDenom[dn]; exists {
				continue
			}
			sup, sErr := s.chain.TotalSupply(ctx, dn)
			if sErr != nil {
				writeError(w, http.StatusBadGateway, "chain total supply ("+dn+"): "+sErr.Error())
				return
			}
			totalSupplyByDenom[dn] = sup
		}
	}

	cfgView, err := s.queryContractConfig(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "contract config: "+err.Error())
		return
	}
	convRates, err := s.queryCurrencyConversion(ctx, cfgView)
	if err != nil {
		writeError(w, http.StatusBadGateway, "currency conversion rates: "+err.Error())
		return
	}
	currencies = sanitizeCurrenciesForRole(cur.Role, currencies)
	cfgView, convRates = sanitizeContractConfigForRole(cur.Role, cfgView, convRates)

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
	vaults = filterVaultsForRole(vaults, cur, showCB, adminAddrs)

	txFilter := LedgerFilter{Limit: 200}
	if cur.Role == "child" {
		txFilter.Addr = cur.WalletAddr
	} else if cur.Role == "parent" && !showCB {
		txFilter.RestrictToAddrs = true
		txFilter.AllowedAddrs = nonAdminAddrs
	}
	txs, err := s.store.ListLedgerFiltered(ctx, txFilter)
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
		"user":                        cur,
		"bank_name":                   bankName,
		"address_prefix":              s.addressPrefix(),
		"family_timezone":             s.cfg.FamilyTimezone,
		"show_cb_accounts_to_parents": showCB,
		"grand_total_urub":            grandTotal,
		"total_supply_urub":           totalSupply,
		"total_supply_by_denom":       totalSupplyByDenom,
		"contract_addr":               s.boot.ContractAddr,
		"contract_config":             cfgView,
		"currencies":                  currencies,
		"conversion_rates":            convRates,
		"node":                        st,
		"members":                     members,
		"invites":                     invites,
		"categories":                  cats,
		"transactions":                txs,
		"tasks":                       tasks,
		"vaults":                      vaults,
	})
}

func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	showCB, err := s.store.GetShowCBAccountsToParents(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "get show_cb_accounts_to_parents: "+err.Error())
		return
	}
	members, grandTotal, _, err := s.listMembersForRole(ctx, cur, showCB)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"members":          members,
		"grand_total_urub": grandTotal,
	})
}

func (s *Server) handleGetFamilySettings(w http.ResponseWriter, r *http.Request) {
	showCB, err := s.store.GetShowCBAccountsToParents(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"show_cb_accounts_to_parents": showCB,
	})
}

func (s *Server) handleUpdateFamilySettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ShowCBAccountsToParents *bool `json:"show_cb_accounts_to_parents"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.ShowCBAccountsToParents == nil {
		writeError(w, http.StatusBadRequest, "show_cb_accounts_to_parents is required")
		return
	}
	if err := s.store.SetShowCBAccountsToParents(r.Context(), *req.ShowCBAccountsToParents); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"show_cb_accounts_to_parents": *req.ShowCBAccountsToParents,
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

func (s *Server) handleListCurrencies(w http.ResponseWriter, r *http.Request) {
	cur := userFromCtx(r.Context())
	tokens, err := s.chain.ListTokens(r.Context())
	if err != nil {
		writeError(w, http.StatusBadGateway, "list currencies: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"currencies": sanitizeCurrenciesForRole(cur.Role, tokens)})
}

func (s *Server) handleCreateCurrency(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom         string  `json:"denom"`
		Symbol        string  `json:"symbol"`
		Name          string  `json:"name"`
		Decimal       *uint64 `json:"decimal"`
		InitialSupply int64   `json:"initial_supply"`
		ToUserID      string  `json:"to_user_id"`
		ToAddr        string  `json:"to_addr"`
		Comment       string  `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.InitialSupply < 0 {
		writeError(w, http.StatusBadRequest, "initial_supply must be non-negative")
		return
	}
	lookupKey := firstNonEmpty(req.Symbol, req.Denom)
	preset, ok := LookupCurrencyPreset(lookupKey)
	if !ok {
		writeError(w, http.StatusBadRequest, "поддерживаются валюты RUB (urub), USD (uusd), EUR (ueur), BONUS (ubonus)")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = preset.Name
	}
	decimal := preset.Decimal
	if req.Decimal != nil {
		decimal = *req.Decimal
	}
	exists, err := s.chain.TokenExists(ctx, preset.Denom)
	if err != nil {
		writeError(w, http.StatusBadGateway, "check currency: "+err.Error())
		return
	}
	if exists {
		writeError(w, http.StatusConflict, "валюта "+preset.Symbol+" уже выпущена в FirmaChain")
		return
	}

	var msgs []sdk.Msg
	if req.InitialSupply == 0 {
		msgs = []sdk.Msg{
			tokentypes.NewMsgCreateToken(s.boot.TreasuryAddr, name, preset.Symbol, "", math.NewInt(1), decimal, true, true),
			tokentypes.NewMsgBurn(s.boot.TreasuryAddr, preset.Denom, math.NewInt(1)),
		}
	} else {
		toAddr := strings.TrimSpace(req.ToAddr)
		if toAddr != "" {
			norm, nErr := s.normalizeInputAddr(toAddr)
			if nErr != nil {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес получателя (ожидается 0x... EIP-55 или %s1...): %v", s.addressPrefix(), nErr))
				return
			}
			toAddr = norm
		}
		if toAddr == "" && req.ToUserID != "" {
			u, uErr := s.store.GetUserByID(ctx, req.ToUserID)
			if uErr != nil {
				writeError(w, http.StatusNotFound, "получатель не найден")
				return
			}
			toAddr = u.WalletAddr
		}
		if toAddr == "" {
			toAddr = cur.WalletAddr
		}
		msgs = append(msgs, tokentypes.NewMsgCreateToken(s.boot.TreasuryAddr, name, preset.Symbol, "", math.NewInt(req.InitialSupply), decimal, true, true))
		if toAddr != s.boot.TreasuryAddr {
			msgs = append(msgs, &banktypes.MsgSend{
				FromAddress: s.boot.TreasuryAddr,
				ToAddress:   toAddr,
				Amount:      sdk.NewCoins(sdk.NewInt64Coin(preset.Denom, req.InitialSupply)),
			})
		}
	}

	memo := strings.TrimSpace(req.Comment)
	if memo == "" {
		memo = fmt.Sprintf("Выпуск валюты %s (%s)", preset.Symbol, name)
	}
	res, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, memo, msgs...)
	if err != nil {
		writeError(w, http.StatusBadGateway, "выпуск валюты отклонён узлом: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("create currency: indexer sync warning: %v", syncErr)
	}
	if strings.TrimSpace(req.Comment) != "" {
		if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, "emission", strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0); annErr != nil {
			log.Printf("create currency: annotation save warning: %v", annErr)
		}
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"tx_hash":  res.TxHash,
		"height":   res.Height,
		"token_id": preset.Denom,
		"symbol":   preset.Symbol,
		"name":     name,
		"decimal":  decimal,
	})
}

func (s *Server) handleTreasuryMint(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom      string `json:"denom"`
		Amount     int64  `json:"amount"`
		AmountUrub int64  `json:"amount_urub"`
		ToUserID   string `json:"to_user_id"`
		ToAddr     string `json:"to_addr"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	amount := req.Amount
	if amount <= 0 {
		amount = req.AmountUrub
	}
	if amount <= 0 {
		writeError(w, http.StatusBadRequest, "amount must be positive")
		return
	}
	denom := strings.TrimSpace(req.Denom)
	if denom == "" {
		denom = DefaultRubDenom
	}
	preset, ok := LookupCurrencyPreset(denom)
	if !ok {
		writeError(w, http.StatusBadRequest, "неподдерживаемая валюта: "+denom)
		return
	}
	denom = preset.Denom

	exists, err := s.chain.TokenExists(ctx, denom)
	if err != nil {
		writeError(w, http.StatusBadGateway, "check currency: "+err.Error())
		return
	}
	if !exists {
		writeError(w, http.StatusBadRequest, "валюта "+preset.Symbol+" ещё не выпущена; сначала добавьте её в Казне")
		return
	}

	toAddr := strings.TrimSpace(req.ToAddr)
	if toAddr != "" {
		norm, nErr := s.normalizeInputAddr(toAddr)
		if nErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес получателя (ожидается 0x... EIP-55 или %s1...): %v", s.addressPrefix(), nErr))
			return
		}
		toAddr = norm
	}
	if toAddr == "" && req.ToUserID != "" {
		u, uErr := s.store.GetUserByID(ctx, req.ToUserID)
		if uErr != nil {
			writeError(w, http.StatusNotFound, "получатель не найден")
			return
		}
		toAddr = u.WalletAddr
	}
	if toAddr == "" {
		toAddr = cur.WalletAddr
	}
	msg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, denom, math.NewInt(amount), toAddr)
	res, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, req.Comment, msg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("treasury mint: indexer sync warning: %v", syncErr)
	}
	if strings.TrimSpace(req.Comment) != "" {
		if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, "emission", strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0); annErr != nil {
			log.Printf("treasury mint: annotation save warning: %v", annErr)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height, "denom": denom, "amount": amount})
}

func (s *Server) handleTreasuryBurn(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom   string `json:"denom"`
		Amount  int64  `json:"amount"`
		Comment string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Amount <= 0 {
		writeError(w, http.StatusBadRequest, "amount must be positive")
		return
	}
	denom := strings.TrimSpace(req.Denom)
	if denom == "" {
		denom = DefaultRubDenom
	}
	preset, ok := LookupCurrencyPreset(denom)
	if !ok {
		writeError(w, http.StatusBadRequest, "неподдерживаемая валюта: "+denom)
		return
	}
	denom = preset.Denom

	exists, err := s.chain.TokenExists(ctx, denom)
	if err != nil {
		writeError(w, http.StatusBadGateway, "check currency: "+err.Error())
		return
	}
	if !exists {
		writeError(w, http.StatusBadRequest, "валюта "+preset.Symbol+" ещё не выпущена")
		return
	}

	var msgs []sdk.Msg
	var signers []*secp256k1.PrivKey
	if cur.WalletAddr != s.boot.TreasuryAddr {
		curPriv, decErr := s.decryptUserKey(cur)
		if decErr != nil {
			writeError(w, http.StatusInternalServerError, decErr.Error())
			return
		}
		msgs = append(msgs, &banktypes.MsgSend{
			FromAddress: cur.WalletAddr,
			ToAddress:   s.boot.TreasuryAddr,
			Amount:      sdk.NewCoins(sdk.NewInt64Coin(denom, req.Amount)),
		})
		signers = append(signers, curPriv)
	}
	msgs = append(msgs, tokentypes.NewMsgBurn(s.boot.TreasuryAddr, denom, math.NewInt(req.Amount)))
	signers = append(signers, s.boot.TreasuryPriv)

	res, err := s.chain.BroadcastMultiSignerMsgs(ctx, signers, strings.TrimSpace(req.Comment), msgs...)
	if err != nil {
		writeError(w, http.StatusBadRequest, "сжигание отклонено узлом: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("treasury burn: indexer sync warning: %v", syncErr)
	}
	if strings.TrimSpace(req.Comment) != "" {
		if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, "other", strings.TrimSpace(req.Comment), "[]", cur.WalletAddr, 0); annErr != nil {
			log.Printf("treasury burn: annotation save warning: %v", annErr)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height, "denom": denom, "amount": req.Amount})
}

func (s *Server) handleTreasuryDistribute(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom     string `json:"denom"`
		Transfers []struct {
			ToUserID   string `json:"to_user_id"`
			ToAddr     string `json:"to_addr"`
			Denom      string `json:"denom"`
			Amount     int64  `json:"amount"`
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
	defaultDenom := strings.TrimSpace(req.Denom)
	if defaultDenom == "" {
		defaultDenom = DefaultRubDenom
	}
	if !IsCurrencyDenom(defaultDenom) {
		writeError(w, http.StatusBadRequest, "denom must be urub, uusd, or ueur")
		return
	}
	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	msgs := make([]sdk.Msg, 0, len(req.Transfers))
	for _, t := range req.Transfers {
		amt := t.Amount
		if amt <= 0 {
			amt = t.AmountUrub
		}
		if amt <= 0 {
			continue
		}
		denom := strings.TrimSpace(t.Denom)
		if denom == "" {
			denom = defaultDenom
		}
		if !IsCurrencyDenom(denom) {
			writeError(w, http.StatusBadRequest, "unsupported transfer denom: "+denom)
			return
		}
		dest := strings.TrimSpace(t.ToAddr)
		if dest != "" {
			norm, nErr := s.normalizeInputAddr(dest)
			if nErr != nil {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес получателя (ожидается 0x... EIP-55 или %s1...): %v", s.addressPrefix(), nErr))
				return
			}
			dest = norm
		}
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
			Amount:      sdk.NewCoins(sdk.NewInt64Coin(denom, amt)),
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
		Denom  string `json:"denom"`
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
		denom = strings.TrimSpace(req.Denom)
		if denom == "" {
			denom = DefaultRubDenom
		}
		preset, ok := LookupCurrencyPreset(denom)
		if !ok || preset.Denom == DefaultBonusDenom {
			writeError(w, http.StatusBadRequest, "резерв выкупа поддерживает только денежные валюты (urub, uusd, ueur)")
			return
		}
		denom = preset.Denom
		execPayload = `{"fund_redemption_reserve":{}}`
	case "bonus":
		denom = DefaultBonusDenom
		execPayload = `{"fund_bonus_pool":{}}`
	default:
		writeError(w, http.StatusBadRequest, "kind must be interest, redemption, or bonus")
		return
	}

	if err := ensureCurrencyToken(ctx, s.chain, s.boot.TreasuryPriv, s.boot.TreasuryAddr, denom); err != nil {
		writeError(w, http.StatusBadGateway, "ensure token for reserve: "+err.Error())
		return
	}

	mintMsg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, denom, math.NewInt(req.Amount), s.boot.TreasuryAddr)
	execMsg := &wasmtypes.MsgExecuteContract{
		Sender:   s.boot.TreasuryAddr,
		Contract: s.boot.ContractAddr,
		Msg:      []byte(execPayload),
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(denom, req.Amount)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "fund reserve "+req.Kind+" "+denom, mintMsg, execMsg)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("fund reserve: indexer sync warning: %v", syncErr)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height, "denom": denom})
}

func (s *Server) handleListTxs(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	qParams := r.URL.Query()

	limit := 200
	if l := strings.TrimSpace(qParams.Get("limit")); l != "" {
		if n, err := strconv.Atoi(l); err == nil && n > 0 {
			if n > 500 {
				n = 500
			}
			limit = n
		}
	}

	rawIBAN := strings.TrimSpace(qParams.Get("iban"))
	memberID := strings.TrimSpace(qParams.Get("member_id"))
	addrParam := strings.TrimSpace(qParams.Get("addr"))
	if addrParam != "" {
		if strings.HasPrefix(addrParam, "0x") || strings.HasPrefix(addrParam, "0X") {
			norm, nErr := s.normalizeInputAddr(addrParam)
			if nErr != nil {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный 0x-адрес в параметре addr: %v", nErr))
				return
			}
			addrParam = norm
		} else if norm, nErr := s.normalizeInputAddr(addrParam); nErr == nil {
			addrParam = norm
		}
	}
	denomParam := strings.ToLower(strings.TrimSpace(qParams.Get("denom")))
	if denomParam == "all" {
		denomParam = ""
	}
	opKind := strings.TrimSpace(qParams.Get("op_kind"))
	if opKind == "all" {
		opKind = ""
	}
	searchQ := strings.TrimSpace(qParams.Get("q"))

	var filterAddr, filterDenom string
	filterDenom = denomParam

	var (
		hideAdminFromParent bool
		adminAddrs          map[string]bool
		nonAdminAddrs       []string
	)
	if cur.Role == "parent" {
		showCB, err := s.store.GetShowCBAccountsToParents(ctx)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if !showCB {
			hideAdminFromParent = true
			users, uErr := s.store.ListUsers(ctx)
			if uErr != nil {
				writeError(w, http.StatusInternalServerError, uErr.Error())
				return
			}
			adminAddrs, nonAdminAddrs, _ = splitUserAddrs(users)
		}
	}

	if rawIBAN != "" {
		resolved, err := s.resolveFamilyIBAN(ctx, rawIBAN)
		if err != nil {
			if errors.Is(err, ErrIBANFormat) || errors.Is(err, ErrIBANChecksum) {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			if errors.Is(err, ErrNotFound) {
				writeError(w, http.StatusNotFound, "счёт с указанным IBAN не найден в семье")
				return
			}
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		if cur.Role == "child" && (resolved.WalletAddr != cur.WalletAddr || resolved.UserID != cur.ID) {
			writeError(w, http.StatusForbidden, "ребёнку доступен просмотр выписки только по собственным счетам")
			return
		}
		if hideAdminFromParent && resolved.Role == "admin" {
			writeError(w, http.StatusForbidden, "просмотр счетов Центробанка скрыт настройками администратора")
			return
		}
		if denomParam != "" && denomParam != resolved.Denom {
			writeError(w, http.StatusBadRequest, "указанная валюта не совпадает с валютой IBAN")
			return
		}
		if memberID != "" && memberID != resolved.UserID {
			writeError(w, http.StatusBadRequest, "указанный участник не совпадает с владельцем IBAN")
			return
		}
		if addrParam != "" && addrParam != resolved.WalletAddr {
			writeError(w, http.StatusBadRequest, "указанный адрес не совпадает с владельцем IBAN")
			return
		}
		filterAddr = resolved.WalletAddr
		filterDenom = resolved.Denom
	} else {
		if memberID != "" {
			if cur.Role == "child" && memberID != cur.ID {
				writeError(w, http.StatusForbidden, "ребёнку доступен просмотр операций только по своим счетам")
				return
			}
			u, err := s.store.GetUserByID(ctx, memberID)
			if err != nil {
				if errors.Is(err, ErrNotFound) {
					writeError(w, http.StatusNotFound, "участник семьи не найден")
					return
				}
				writeError(w, http.StatusInternalServerError, err.Error())
				return
			}
			if hideAdminFromParent && u.Role == "admin" {
				writeError(w, http.StatusForbidden, "просмотр счетов Центробанка скрыт настройками администратора")
				return
			}
			if addrParam != "" && addrParam != u.WalletAddr {
				writeError(w, http.StatusBadRequest, "указанный адрес не совпадает с выбранным участником")
				return
			}
			filterAddr = u.WalletAddr
		} else if addrParam != "" {
			if cur.Role == "child" && addrParam != cur.WalletAddr {
				writeError(w, http.StatusForbidden, "ребёнку доступен просмотр операций только по своим счетам")
				return
			}
			if hideAdminFromParent && adminAddrs[addrParam] {
				writeError(w, http.StatusForbidden, "просмотр счетов Центробанка скрыт настройками администратора")
				return
			}
			filterAddr = addrParam
		}
	}

	if cur.Role == "child" && filterAddr == "" {
		filterAddr = cur.WalletAddr
	}

	ledgerFilter := LedgerFilter{
		Addr:   filterAddr,
		Denom:  filterDenom,
		OpKind: opKind,
		Query:  searchQ,
		Limit:  limit,
	}
	if hideAdminFromParent {
		ledgerFilter.RestrictToAddrs = true
		ledgerFilter.AllowedAddrs = nonAdminAddrs
	}
	entries, err := s.store.ListLedgerFiltered(ctx, ledgerFilter)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"transactions": entries})
}

func (s *Server) resolveFamilyIBAN(ctx context.Context, rawIBAN string) (*ResolvedIBAN, error) {
	norm, err := ValidateIBAN(rawIBAN)
	if err != nil {
		return nil, err
	}
	users, err := s.store.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	allBalances := make([]map[string]int64, 0, len(users))
	for _, u := range users {
		bals, bErr := s.chain.Balances(ctx, u.WalletAddr)
		if bErr != nil {
			return nil, fmt.Errorf("chain balances for %s: %w", u.WalletAddr, bErr)
		}
		allBalances = append(allBalances, bals)
	}
	denoms, err := s.collectActiveDenoms(ctx, allBalances)
	if err != nil {
		return nil, err
	}
	return ResolveIBAN(norm, users, denoms)
}

func (s *Server) handleResolveIBAN(w http.ResponseWriter, r *http.Request) {
	raw := strings.TrimSpace(r.URL.Query().Get("iban"))
	if raw == "" {
		writeError(w, http.StatusBadRequest, "параметр iban обязателен")
		return
	}
	resolved, err := s.resolveFamilyIBAN(r.Context(), raw)
	if err != nil {
		if errors.Is(err, ErrIBANFormat) || errors.Is(err, ErrIBANChecksum) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if errors.Is(err, ErrNotFound) {
			writeError(w, http.StatusNotFound, "счёт с указанным IBAN не найден в семейном банке")
			return
		}
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, resolved)
}

func (s *Server) handleResolveAddress(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	raw := strings.TrimSpace(r.URL.Query().Get("address"))
	if raw == "" {
		writeError(w, http.StatusBadRequest, "параметр address обязателен")
		return
	}
	prefix := s.addressPrefix()
	walletAddr, walletAddrHex, inputFormat, err := appparams.NormalizeAccountAddressForPrefix(raw, prefix)
	if err != nil {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес (ожидается строгий 0x... EIP-55 или %s1...): %v", prefix, err))
		return
	}

	resp := map[string]any{
		"wallet_addr":     walletAddr,
		"wallet_addr_hex": walletAddrHex,
		"address_prefix":  prefix,
		"input_format":    inputFormat,
	}

	cur := s.currentUser(r)
	if cur == nil {
		writeJSON(w, http.StatusOK, resp)
		return
	}

	showCB := true
	if cur.Role == "parent" {
		if v, sErr := s.store.GetShowCBAccountsToParents(ctx); sErr == nil {
			showCB = v
		} else {
			showCB = false
		}
	}

	var matched *User
	if u, uErr := s.store.GetUserByWallet(ctx, walletAddr); uErr == nil && u != nil {
		if !(cur.Role == "parent" && !showCB && u.Role == "admin") {
			matched = u
		}
	}

	resp["is_family_member"] = matched != nil
	if matched != nil {
		denoms := normalizeFamilyDenoms(nil)
		if s.chain != nil {
			if active, dErr := s.collectActiveDenoms(ctx, nil); dErr == nil && len(active) > 0 {
				denoms = active
			}
		}
		ibans := make(map[string]string, len(denoms))
		for _, denom := range denoms {
			if derived, dErr := DeriveIBANForPrefix(matched.WalletAddr, denom, prefix); dErr == nil {
				ibans[denom] = derived
			}
		}
		primaryIBAN := ibans[DefaultRubDenom]
		resp["user_id"] = matched.ID
		resp["display_name"] = matched.DisplayName
		resp["role"] = matched.Role
		resp["iban"] = primaryIBAN
		resp["iban_formatted"] = FormatIBAN(primaryIBAN)
		resp["ibans"] = ibans
	}

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handlePayResolve(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	rawURL := strings.TrimSpace(r.URL.Query().Get("url"))
	prefix := s.addressPrefix()
	parsed, perr := ParsePaymentURLWithPrefix(rawURL, prefix)
	if perr != nil {
		writeJSON(w, http.StatusBadRequest, perr)
		return
	}

	users, err := s.store.ListUsers(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "list users: "+err.Error())
		return
	}

	var matchedUser *User
	var recipientAddr string
	var recipientIBAN string

	if parsed.RecipientType == "bech32" || parsed.RecipientType == "hex" {
		if parsed.RecipientType == "hex" {
			b32, bErr := appparams.EIP55ToBech32ForPrefix(parsed.To, prefix)
			if bErr != nil {
				writeJSON(w, http.StatusBadRequest, newPayErr("invalid_recipient", bErr.Error()))
				return
			}
			recipientAddr = b32
		} else {
			recipientAddr = parsed.To
		}
		for i := range users {
			if strings.EqualFold(users[i].WalletAddr, recipientAddr) {
				uCopy := users[i]
				matchedUser = &uCopy
				break
			}
		}
		if iban, derr := DeriveIBANForPrefix(recipientAddr, parsed.Currency.Denom, prefix); derr == nil {
			recipientIBAN = iban
		}
	} else {
		recipientIBAN = parsed.To
		for i := range users {
			derived, derr := DeriveIBANForPrefix(users[i].WalletAddr, parsed.Currency.Denom, prefix)
			if derr == nil && derived == parsed.To {
				uCopy := users[i]
				matchedUser = &uCopy
				recipientAddr = uCopy.WalletAddr
				break
			}
		}
		if matchedUser == nil {
			writeJSON(w, http.StatusBadRequest, newPayErr("recipient_not_found", "семейный IBAN не найден среди счетов участников семьи"))
			return
		}
	}

	isExternal := matchedUser == nil
	isSelf := recipientAddr != "" && strings.EqualFold(recipientAddr, cur.WalletAddr)

	bals, err := s.chain.Balances(ctx, cur.WalletAddr)
	if err != nil {
		writeError(w, http.StatusBadGateway, "chain balances: "+err.Error())
		return
	}
	senderBal := bals[parsed.Currency.Denom]

	origin := ""
	if r.Host != "" {
		scheme := "http"
		if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
			scheme = "https"
		}
		origin = scheme + "://" + r.Host
	}
	webURL, customURI, _ := BuildPaymentURLWithPrefix(origin, prefix, BuildPayURLRequest{
		To:       parsed.To,
		Currency: parsed.Currency.Code,
		Amount:   parsed.Amount,
		Memo:     parsed.Memo,
	})

	resp := map[string]any{
		"version":                  parsed.Version,
		"to":                       parsed.To,
		"recipient_type":           parsed.RecipientType,
		"recipient_addr":           recipientAddr,
		"recipient_addr_hex":       appparams.TryBech32ToEIP55(recipientAddr),
		"recipient_iban":           recipientIBAN,
		"recipient_iban_formatted": FormatIBANGroups(recipientIBAN),
		"recipient_member":         matchedUser,
		"is_external":              isExternal,
		"is_self":                  isSelf,
		"currency":                 parsed.Currency,
		"has_amount":               parsed.HasAmount,
		"amount":                   parsed.Amount,
		"amount_raw":               parsed.AmountRaw,
		"memo":                     parsed.Memo,
		"sender_balance_raw":       senderBal,
		"canonical_url":            webURL,
		"custom_uri":               customURI,
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleTransfer(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		ToUserID   string `json:"to_user_id"`
		ToAddr     string `json:"to_addr"`
		ToIBAN     string `json:"to_iban"`
		Denom      string `json:"denom"`
		Currency   string `json:"currency"`
		AmountUrub int64  `json:"amount_urub"`
		Amount     int64  `json:"amount"`
		AmountRaw  int64  `json:"amount_raw"`
		Comment    string `json:"comment"`
		CategoryID string `json:"category_id"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	amt := req.AmountRaw
	if amt <= 0 {
		amt = req.Amount
	}
	if amt <= 0 {
		amt = req.AmountUrub
	}
	if amt <= 0 {
		writeError(w, http.StatusBadRequest, "сумма перевода должна быть больше 0")
		return
	}

	rawCurInput := strings.TrimSpace(req.Denom)
	if rawCurInput == "" {
		rawCurInput = strings.TrimSpace(req.Currency)
	}
	reqDenom := ""
	if rawCurInput != "" {
		if preset, ok := LookupCurrencyPreset(rawCurInput); ok {
			reqDenom = preset.Denom
		} else if meta, perr := ResolveCurrency(rawCurInput); perr == nil {
			reqDenom = meta.Denom
		} else {
			writeJSON(w, http.StatusBadRequest, perr)
			return
		}
	}
	denom := reqDenom
	dest := strings.TrimSpace(req.ToAddr)
	prefix := s.addressPrefix()
	if dest != "" {
		normDest, nErr := s.normalizeInputAddr(dest)
		if nErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес получателя (ожидается 0x... EIP-55 или %s1...): %v", prefix, nErr))
			return
		}
		dest = normDest
	}
	resolvedIBAN := ""

	if strings.TrimSpace(req.ToIBAN) != "" {
		resolved, err := s.resolveFamilyIBAN(ctx, req.ToIBAN)
		if err != nil {
			if errors.Is(err, ErrIBANFormat) || errors.Is(err, ErrIBANChecksum) {
				writeError(w, http.StatusBadRequest, err.Error())
				return
			}
			if errors.Is(err, ErrNotFound) {
				writeError(w, http.StatusNotFound, "счёт с указанным IBAN не найден в семейном банке")
				return
			}
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
		if reqDenom != "" && reqDenom != resolved.Denom {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("валюта перевода (%s) не совпадает с валютой счёта IBAN (%s)", reqDenom, resolved.Denom))
			return
		}
		dest = resolved.WalletAddr
		denom = resolved.Denom
		resolvedIBAN = resolved.IBAN
	} else {
		if dest == "" && req.ToUserID != "" {
			u, err := s.store.GetUserByID(ctx, req.ToUserID)
			if err != nil {
				writeError(w, http.StatusNotFound, "получатель не найден")
				return
			}
			dest = u.WalletAddr
		}
		if denom == "" {
			denom = DefaultRubDenom
		}
		if denom == "ufct" {
			writeError(w, http.StatusBadRequest, "технический токен ufct нельзя переводить через семейный перевод")
			return
		}
	}

	if dest == "" {
		writeError(w, http.StatusBadRequest, "укажите корректного получателя")
		return
	}
	if strings.EqualFold(dest, cur.WalletAddr) {
		writeError(w, http.StatusBadRequest, "нельзя перевести средства на собственный счёт")
		return
	}

	memo, merr := ValidatePayMemo(req.Comment)
	if merr != nil {
		writeJSON(w, http.StatusBadRequest, merr)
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
		Amount:      sdk.NewCoins(sdk.NewInt64Coin(denom, amt)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, memo, msg)
	if err != nil {
		writeError(w, http.StatusBadRequest, "перевод отклонён узлом: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("transfer: indexer sync warning: %v", syncErr)
	}
	catID := strings.TrimSpace(req.CategoryID)
	if catID == "" {
		catID = "internal"
	}
	if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, catID, memo, "[]", cur.WalletAddr, 0); annErr != nil {
		log.Printf("transfer: annotation save warning: %v", annErr)
	}
	curCode := strings.ToUpper(strings.TrimPrefix(denom, "u"))
	if meta, perr := ResolveCurrency(denom); perr == nil {
		curCode = meta.Code
	}
	resp := map[string]any{
		"tx_hash":     res.TxHash,
		"height":      res.Height,
		"denom":       denom,
		"currency":    curCode,
		"amount":      amt,
		"amount_raw":  amt,
		"to_addr":     dest,
		"to_addr_hex": appparams.TryBech32ToEIP55(dest),
	}
	if resolvedIBAN != "" {
		resp["to_iban"] = resolvedIBAN
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleExpense(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom      string `json:"denom"`
		Amount     int64  `json:"amount"`
		AmountUrub int64  `json:"amount_urub"`
		Title      string `json:"title"`
		CategoryID string `json:"category_id"`
		Comment    string `json:"comment"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	amount := req.Amount
	if amount <= 0 {
		amount = req.AmountUrub
	}
	if amount <= 0 {
		writeError(w, http.StatusBadRequest, "сумма траты должна быть больше 0")
		return
	}
	denom := strings.TrimSpace(req.Denom)
	if denom == "" {
		denom = DefaultRubDenom
	}
	preset, ok := LookupCurrencyPreset(denom)
	if !ok || preset.Denom == DefaultBonusDenom {
		writeError(w, http.StatusBadRequest, "траты поддерживаются только в денежных валютах (urub, uusd, ueur)")
		return
	}
	denom = preset.Denom

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	memo := strings.TrimSpace(req.Title)
	if memo == "" {
		memo = strings.TrimSpace(req.Comment)
	}
	payload, err := json.Marshal(map[string]any{
		"record_expense": map[string]any{
			"memo": memo,
		},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	msg := &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(denom, amount)),
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, memo, msg)
	if err != nil {
		writeError(w, http.StatusBadRequest, "трата отклонена: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("expense: indexer sync warning: %v", syncErr)
	}
	comment := strings.TrimSpace(req.Comment)
	if comment == "" {
		comment = memo
	}
	catID := strings.TrimSpace(req.CategoryID)
	if catID == "" {
		catID = "other"
	}
	if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, catID, comment, "[]", cur.WalletAddr, 0); annErr != nil {
		log.Printf("expense: annotation save warning: %v", annErr)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height, "denom": denom, "amount": amount})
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
		EventIndex      *int   `json:"event_index"`
		CategoryID      string `json:"category_id"`
		Comment         string `json:"comment"`
		TagsJSON        string `json:"tags_json"`
		ExpectedVersion int64  `json:"expected_version"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	eventIdx := 0
	if evStr := strings.TrimSpace(r.PathValue("event_index")); evStr != "" {
		parsed, pErr := strconv.Atoi(evStr)
		if pErr != nil || parsed < 0 {
			writeError(w, http.StatusBadRequest, "invalid event_index")
			return
		}
		eventIdx = parsed
	} else if evQ := strings.TrimSpace(r.URL.Query().Get("event_index")); evQ != "" {
		parsed, pErr := strconv.Atoi(evQ)
		if pErr != nil || parsed < 0 {
			writeError(w, http.StatusBadRequest, "invalid event_index")
			return
		}
		eventIdx = parsed
	} else if req.EventIndex != nil {
		if *req.EventIndex < 0 {
			writeError(w, http.StatusBadRequest, "invalid event_index")
			return
		}
		eventIdx = *req.EventIndex
	}

	if cur.Role == "child" {
		entry, lErr := s.store.GetLedgerEntry(ctx, txHash, msgIdx, eventIdx)
		if errors.Is(lErr, ErrNotFound) {
			writeError(w, http.StatusForbidden, "ребёнку доступно редактирование только собственных операций")
			return
		}
		if lErr != nil {
			writeError(w, http.StatusInternalServerError, lErr.Error())
			return
		}
		if entry.SenderAddr != cur.WalletAddr && entry.RecipientAddr != cur.WalletAddr {
			writeError(w, http.StatusForbidden, "ребёнку доступно редактирование только собственных операций")
			return
		}
	} else if cur.Role == "parent" {
		showCB, sErr := s.store.GetShowCBAccountsToParents(ctx)
		if sErr != nil {
			writeError(w, http.StatusInternalServerError, sErr.Error())
			return
		}
		if !showCB {
			entry, lErr := s.store.GetLedgerEntry(ctx, txHash, msgIdx, eventIdx)
			if errors.Is(lErr, ErrNotFound) {
				writeError(w, http.StatusForbidden, "операция недоступна при скрытых счетах Центробанка")
				return
			}
			if lErr != nil {
				writeError(w, http.StatusInternalServerError, lErr.Error())
				return
			}
			users, uErr := s.store.ListUsers(ctx)
			if uErr != nil {
				writeError(w, http.StatusInternalServerError, uErr.Error())
				return
			}
			_, _, nonAdminSet := splitUserAddrs(users)
			if !nonAdminSet[entry.SenderAddr] && !nonAdminSet[entry.RecipientAddr] {
				writeError(w, http.StatusForbidden, "операция Центробанка скрыта настройками администратора")
				return
			}
		}
	}

	ann, err := s.store.UpsertAnnotationEvent(ctx, txHash, msgIdx, eventIdx, req.CategoryID, req.Comment, req.TagsJSON, cur.WalletAddr, req.ExpectedVersion)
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
	if cur.Role == "child" {
		writeError(w, http.StatusForbidden, "отчёты и аналитика доступны только родителям")
		return
	}
	period := r.URL.Query().Get("period")
	slice := r.URL.Query().Get("slice")
	memberID := r.URL.Query().Get("member_id")

	includeAdmin := true
	if cur.Role == "parent" {
		showCB, err := s.store.GetShowCBAccountsToParents(ctx)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		includeAdmin = showCB
	}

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
		if !includeAdmin && u.Role == "admin" {
			writeError(w, http.StatusForbidden, "отчёты по счетам Центробанка скрыты настройками администратора")
			return
		}
		targetAddr = u.WalletAddr
	}
	rep, err := s.store.BuildReportForRole(ctx, period, slice, targetAddr, includeAdmin, time.Now().UTC(), s.cfg.Location())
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
		RewardDenom  string `json:"reward_denom"`
		RewardAmount int64  `json:"reward_amount"`
		RewardUbonus int64  `json:"reward_ubonus"`
		AssigneeID   string `json:"assignee_id"`
		AssigneeAddr string `json:"assignee_addr"`
		DueTS        *int64 `json:"due_ts"`
		Recurrence   string `json:"recurrence"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		writeError(w, http.StatusBadRequest, "укажите название задания")
		return
	}
	rewardDenom := strings.TrimSpace(req.RewardDenom)
	if rewardDenom == "" {
		rewardDenom = DefaultBonusDenom
	}
	if !IsSupportedRewardDenom(rewardDenom) {
		writeError(w, http.StatusBadRequest, "неподдерживаемая валюта награды (допустимы ubonus, urub, uusd, ueur)")
		return
	}
	rewardAmount := req.RewardAmount
	if rewardAmount <= 0 {
		rewardAmount = req.RewardUbonus
	}
	if rewardAmount <= 0 {
		writeError(w, http.StatusBadRequest, "размер награды должен быть больше 0")
		return
	}
	recurrence := strings.TrimSpace(req.Recurrence)
	if recurrence == "" {
		recurrence = "one_time"
	}
	switch recurrence {
	case "one_time", "daily", "weekly", "repeatable":
	default:
		writeError(w, http.StatusBadRequest, "recurrence must be one_time, daily, weekly, or repeatable")
		return
	}

	var assignee any
	if strings.TrimSpace(req.AssigneeAddr) != "" {
		addr, nErr := s.normalizeInputAddr(req.AssigneeAddr)
		if nErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес исполнителя: %v", nErr))
			return
		}
		u, err := s.store.GetUserByWallet(ctx, addr)
		if err != nil {
			writeError(w, http.StatusBadRequest, "указанный исполнитель не найден")
			return
		}
		if u.Role != "child" {
			writeError(w, http.StatusBadRequest, "исполнителем задания может быть только ребёнок")
			return
		}
		assignee = addr
	} else if strings.TrimSpace(req.AssigneeID) != "" {
		u, err := s.store.GetUserByID(ctx, strings.TrimSpace(req.AssigneeID))
		if err != nil {
			writeError(w, http.StatusBadRequest, "указанный ребёнок не найден")
			return
		}
		if u.Role != "child" {
			writeError(w, http.StatusBadRequest, "исполнителем задания может быть только ребёнок")
			return
		}
		assignee = u.WalletAddr
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	rewardUbonusStr := "0"
	if rewardDenom == DefaultBonusDenom {
		rewardUbonusStr = strconv.FormatInt(rewardAmount, 10)
	}
	payload, _ := json.Marshal(map[string]any{
		"create_task": map[string]any{
			"title":         title,
			"description":   strings.TrimSpace(req.Description),
			"reward_denom":  rewardDenom,
			"reward_amount": strconv.FormatInt(rewardAmount, 10),
			"reward_ubonus": rewardUbonusStr,
			"assignee":      assignee,
			"due_ts":        req.DueTS,
			"recurrence":    recurrence,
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
	cur := userFromCtx(r.Context())
	if cur == nil || cur.Role != "child" {
		writeError(w, http.StatusForbidden, "брать задания может только ребёнок")
		return
	}
	s.execTaskAction(w, r, "claim_task", nil)
}

func (s *Server) handleSubmitTask(w http.ResponseWriter, r *http.Request) {
	cur := userFromCtx(r.Context())
	if cur == nil || cur.Role != "child" {
		writeError(w, http.StatusForbidden, "отмечать выполнение задания может только ребёнок")
		return
	}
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
	ctx := r.Context()
	cur := userFromCtx(ctx)
	taskID, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid task id")
		return
	}
	var req struct {
		ExpectedRound *uint64 `json:"expected_round"`
	}
	_ = decodeJSON(r, &req)

	task, err := s.queryTask(ctx, taskID)
	if err != nil {
		writeError(w, http.StatusBadGateway, "не удалось прочитать задание: "+err.Error())
		return
	}
	if task.Status != "submitted" {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("задание #%d не находится на проверке (текущий статус: %s)", taskID, task.Status))
		return
	}
	if req.ExpectedRound != nil && *req.ExpectedRound > 0 && task.Round > 0 && *req.ExpectedRound != task.Round {
		writeError(w, http.StatusConflict, fmt.Sprintf("задание #%d уже перешло в раунд %d (ожидался %d)", taskID, task.Round, *req.ExpectedRound))
		return
	}

	rewardDenom := firstNonEmpty(task.RewardDenom, DefaultBonusDenom)
	rewardAmtStr := firstNonEmpty(task.RewardAmount, task.RewardUbonus)
	rewardAmt, parseErr := strconv.ParseInt(rewardAmtStr, 10, 64)
	if parseErr != nil || rewardAmt <= 0 {
		writeError(w, http.StatusBadRequest, "некорректный размер награды задания")
		return
	}

	var expectedRound *uint64
	if req.ExpectedRound != nil && *req.ExpectedRound > 0 {
		expectedRound = req.ExpectedRound
	} else if task.Round > 0 {
		rCopy := task.Round
		expectedRound = &rCopy
	}

	var funds sdk.Coins
	if rewardDenom == DefaultBonusDenom {
		cfgView, cfgErr := s.queryContractConfig(ctx)
		if cfgErr != nil {
			writeError(w, http.StatusBadGateway, "contract config: "+cfgErr.Error())
			return
		}
		poolAvail, poolParseErr := strconv.ParseInt(strings.TrimSpace(cfgView.BonusEmissionPoolUbonus), 10, 64)
		if poolParseErr != nil || poolAvail < 0 {
			writeError(w, http.StatusBadGateway, "некорректный ответ контракта по пулу бонусов")
			return
		}
		if poolAvail < rewardAmt {
			shortfall := rewardAmt - poolAvail
			if err := ensureCurrencyToken(ctx, s.chain, s.boot.TreasuryPriv, s.boot.TreasuryAddr, DefaultBonusDenom); err != nil {
				writeError(w, http.StatusBadGateway, "не удалось создать токен бонусов: "+err.Error())
				return
			}
			mintMsg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, DefaultBonusDenom, math.NewInt(shortfall), s.boot.TreasuryAddr)
			fundMsg := &wasmtypes.MsgExecuteContract{
				Sender:   s.boot.TreasuryAddr,
				Contract: s.boot.ContractAddr,
				Msg:      []byte(`{"fund_bonus_pool":{}}`),
				Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultBonusDenom, shortfall)),
			}
			if _, fErr := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "auto-fund bonus pool", mintMsg, fundMsg); fErr != nil {
				writeError(w, http.StatusBadGateway, "не удалось пополнить пул бонусов: "+fErr.Error())
				return
			}
		}
	} else {
		bals, bErr := s.chain.Balances(ctx, cur.WalletAddr)
		if bErr != nil {
			writeError(w, http.StatusBadGateway, "проверка баланса родителя: "+bErr.Error())
			return
		}
		avail := bals[rewardDenom]
		if avail < rewardAmt {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("Недостаточно средств на счёте для выплаты награды (%s): доступно %d, требуется %d", rewardDenom, avail, rewardAmt))
			return
		}
		funds = sdk.NewCoins(sdk.NewInt64Coin(rewardDenom, rewardAmt))
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	body := map[string]any{"task_id": taskID}
	if expectedRound != nil {
		body["expected_round"] = *expectedRound
	}
	payload, _ := json.Marshal(map[string]any{"approve_task": body})
	memo := "Награда за задание: " + strings.TrimSpace(task.Title)
	res, err := s.chain.BroadcastMsgs(ctx, priv, memo, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    funds,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	_ = s.indexer.SyncOnce(ctx)
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleRejectTask(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Reason string `json:"reason"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		writeError(w, http.StatusBadRequest, "укажите комментарий для возврата на доработку")
		return
	}
	s.execTaskAction(w, r, "reject_task", map[string]any{"reason": reason})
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

func (s *Server) handleAwardBonus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		ChildID      string `json:"child_id"`
		ChildAddr    string `json:"child_addr"`
		AmountUbonus int64  `json:"amount_ubonus"`
		Reason       string `json:"reason"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.AmountUbonus <= 0 {
		writeError(w, http.StatusBadRequest, "количество бонусов должно быть больше 0")
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		writeError(w, http.StatusBadRequest, "укажите повод начисления бонусов")
		return
	}
	childAddr := strings.TrimSpace(req.ChildAddr)
	if childAddr != "" {
		norm, nErr := s.normalizeInputAddr(childAddr)
		if nErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес ребёнка: %v", nErr))
			return
		}
		childAddr = norm
	}
	if childAddr == "" && req.ChildID != "" {
		u, err := s.store.GetUserByID(ctx, req.ChildID)
		if err != nil {
			writeError(w, http.StatusNotFound, "получатель не найден")
			return
		}
		childAddr = u.WalletAddr
	}
	if childAddr == "" {
		writeError(w, http.StatusBadRequest, "укажите ребёнка для начисления бонусов")
		return
	}

	exists, err := s.chain.TokenExists(ctx, DefaultBonusDenom)
	if err != nil {
		writeError(w, http.StatusBadGateway, "check bonus currency: "+err.Error())
		return
	}
	if !exists {
		writeError(w, http.StatusBadRequest, "валюта BONUS (ubonus) ещё не выпущена; сначала добавьте её в Казне")
		return
	}

	// Ensure bonus emission pool has enough ubonus; top up automatically if needed.
	cfgView, err := s.queryContractConfig(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, "contract config: "+err.Error())
		return
	}
	var poolAvail int64
	if strings.TrimSpace(cfgView.BonusEmissionPoolUbonus) != "" {
		parsedPool, parseErr := strconv.ParseInt(cfgView.BonusEmissionPoolUbonus, 10, 64)
		if parseErr != nil {
			writeError(w, http.StatusBadGateway, "invalid bonus_emission_pool_ubonus: "+parseErr.Error())
			return
		}
		poolAvail = parsedPool
	}
	if poolAvail < req.AmountUbonus {
		shortfall := req.AmountUbonus - poolAvail
		mintMsg := tokentypes.NewMsgMint(s.boot.TreasuryAddr, DefaultBonusDenom, math.NewInt(shortfall), s.boot.TreasuryAddr)
		fundMsg := &wasmtypes.MsgExecuteContract{
			Sender:   s.boot.TreasuryAddr,
			Contract: s.boot.ContractAddr,
			Msg:      []byte(`{"fund_bonus_pool":{}}`),
			Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultBonusDenom, shortfall)),
		}
		if _, err := s.chain.BroadcastMsgs(ctx, s.boot.TreasuryPriv, "пополнение бонусного пула", mintMsg, fundMsg); err != nil {
			writeError(w, http.StatusBadGateway, "не удалось пополнить бонусный пул: "+err.Error())
			return
		}
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload, err := json.Marshal(map[string]any{
		"award_bonus": map[string]any{
			"child":         childAddr,
			"amount_ubonus": strconv.FormatInt(req.AmountUbonus, 10),
			"reason":        reason,
		},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, reason, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, "начисление бонусов отклонено: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("award bonus: indexer sync warning: %v", syncErr)
	}
	if _, annErr := s.store.UpsertAnnotationEvent(ctx, res.TxHash, 0, 0, "bonus", reason, "[]", cur.WalletAddr, 0); annErr != nil {
		log.Printf("award bonus: annotation save warning: %v", annErr)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height})
}

func (s *Server) handleUpdateBonusRate(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		Denom             string `json:"denom"`
		AmountPerBonusNum uint64 `json:"amount_per_bonus_num"`
		BonusDen          uint64 `json:"bonus_den"`
		MinConvertUbonus  uint64 `json:"min_convert_ubonus"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	denom := strings.TrimSpace(req.Denom)
	if denom == "" {
		denom = DefaultRubDenom
	}
	preset, ok := LookupCurrencyPreset(denom)
	if !ok || preset.Denom == DefaultBonusDenom {
		writeError(w, http.StatusBadRequest, "курс конвертации поддерживается только для денежных валют (urub, uusd, ueur)")
		return
	}
	denom = preset.Denom
	if req.AmountPerBonusNum == 0 || req.BonusDen == 0 {
		writeError(w, http.StatusBadRequest, "числитель и знаменатель курса должны быть больше 0")
		return
	}
	minConv := req.MinConvertUbonus
	if minConv == 0 {
		minConv = 1
	}

	priv, err := s.decryptUserKey(cur)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	payload, err := json.Marshal(map[string]any{
		"set_currency_conversion_rate": map[string]any{
			"denom":                denom,
			"amount_per_bonus_num": req.AmountPerBonusNum,
			"bonus_den":            req.BonusDen,
			"min_convert_ubonus":   strconv.FormatUint(minConv, 10),
		},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	memo := fmt.Sprintf("Курс бонусов (%s): %d за %d ★", preset.Symbol, req.AmountPerBonusNum, req.BonusDen)
	res, err := s.chain.BroadcastMsgs(ctx, priv, memo, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, "не удалось обновить курс: "+err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("update bonus rate: indexer sync warning: %v", syncErr)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"tx_hash":              res.TxHash,
		"height":               res.Height,
		"denom":                denom,
		"amount_per_bonus_num": req.AmountPerBonusNum,
		"bonus_den":            req.BonusDen,
		"min_convert_ubonus":   minConv,
	})
}

func (s *Server) handleConvertBonus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	var req struct {
		AmountUbonus       int64   `json:"amount_ubonus"`
		TargetDenom        string  `json:"target_denom"`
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
	targetDenom := strings.TrimSpace(req.TargetDenom)
	if targetDenom == "" {
		targetDenom = DefaultRubDenom
	}
	preset, ok := LookupCurrencyPreset(targetDenom)
	if !ok || preset.Denom == DefaultBonusDenom {
		writeError(w, http.StatusBadRequest, "целевая валюта конвертации должна быть urub, uusd или ueur")
		return
	}
	targetDenom = preset.Denom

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
	payload, err := json.Marshal(map[string]any{
		"convert_bonus": map[string]any{
			"target_denom":          targetDenom,
			"auto_deposit_vault_id": req.AutoDepositVaultID,
			"min_block_time":        minBlockTime,
		},
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res, err := s.chain.BroadcastMsgs(ctx, priv, "convert bonus "+preset.Symbol, &wasmtypes.MsgExecuteContract{
		Sender:   cur.WalletAddr,
		Contract: s.boot.ContractAddr,
		Msg:      payload,
		Funds:    sdk.NewCoins(sdk.NewInt64Coin(DefaultBonusDenom, req.AmountUbonus)),
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if syncErr := s.indexer.SyncOnce(ctx); syncErr != nil {
		log.Printf("convert bonus: indexer sync warning: %v", syncErr)
	}
	writeJSON(w, http.StatusOK, map[string]any{"tx_hash": res.TxHash, "height": res.Height, "target_denom": targetDenom})
}

func (s *Server) handleListVaults(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	cur := userFromCtx(ctx)
	vaults, err := s.queryVaultsWithPreview(ctx)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	showCB := true
	var adminAddrs map[string]bool
	if cur.Role == "parent" {
		showCB, err = s.store.GetShowCBAccountsToParents(ctx)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if !showCB {
			users, uErr := s.store.ListUsers(ctx)
			if uErr != nil {
				writeError(w, http.StatusInternalServerError, uErr.Error())
				return
			}
			adminAddrs, _, _ = splitUserAddrs(users)
		}
	}
	vaults = filterVaultsForRole(vaults, cur, showCB, adminAddrs)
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
	if ownerAddr != "" {
		norm, nErr := s.normalizeInputAddr(ownerAddr)
		if nErr != nil {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("некорректный адрес владельца копилки: %v", nErr))
			return
		}
		ownerAddr = norm
	}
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
