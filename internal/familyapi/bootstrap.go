package familyapi

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"strconv"
	"strings"
	"time"

	"cosmossdk.io/math"
	wasmtypes "github.com/CosmWasm/wasmd/x/wasm/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/bech32"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	appparams "github.com/firmachain/firmachain/app/params"
	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

type BootstrapKeyFile struct {
	Address    string `json:"address"`
	PrivKeyHex string `json:"priv_key_hex"`
}

type BootstrapState struct {
	TreasuryPriv *secp256k1.PrivKey
	TreasuryAddr string
	ContractAddr string
}

func extractBech32HRP(addr string) (string, error) {
	trimmed := strings.TrimSpace(addr)
	if trimmed == "" {
		return "", errors.New("empty bech32 address")
	}
	hrp, _, err := bech32.DecodeAndConvert(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid bech32 address %q: %w", addr, err)
	}
	return hrp, nil
}

// VerifyPersistedAddressPrefix checks that expectedPrefix matches app_settings["address_prefix"],
// persisted treasury_addr/contract_addr, all existing users.wallet_addr in SQLite, and
// bootstrap-treasury.json (if present). This prevents accidentally changing ADDRESS_PREFIX
// on an already initialized database or genesis volume.
func VerifyPersistedAddressPrefix(ctx context.Context, expectedPrefix string, bootstrapKeyFile string, store *Store) error {
	if err := appparams.ValidateAddressPrefix(expectedPrefix); err != nil {
		return err
	}

	if saved, err := store.GetSetting(ctx, "address_prefix"); err != nil {
		return fmt.Errorf("read app_settings.address_prefix: %w", err)
	} else if saved != "" && saved != expectedPrefix {
		return fmt.Errorf(
			"ADDRESS_PREFIX mismatch: database was initialized with ADDRESS_PREFIX=%q (app_settings.address_prefix), refusing to start with ADDRESS_PREFIX=%q",
			saved, expectedPrefix,
		)
	}

	for _, key := range []string{"treasury_addr", "contract_addr"} {
		val, err := store.GetSetting(ctx, key)
		if err != nil {
			return fmt.Errorf("read app_settings.%s: %w", key, err)
		}
		if val == "" {
			continue
		}
		hrp, err := extractBech32HRP(val)
		if err != nil {
			return fmt.Errorf("invalid persisted %s in database: %w", key, err)
		}
		if hrp != expectedPrefix {
			return fmt.Errorf(
				"ADDRESS_PREFIX mismatch: persisted %s %q uses prefix %q, refusing to start with ADDRESS_PREFIX=%q",
				key, val, hrp, expectedPrefix,
			)
		}
	}

	users, err := store.ListUsers(ctx)
	if err != nil {
		return fmt.Errorf("list users for address prefix check: %w", err)
	}
	for _, u := range users {
		if strings.TrimSpace(u.WalletAddr) == "" {
			continue
		}
		hrp, err := extractBech32HRP(u.WalletAddr)
		if err != nil {
			return fmt.Errorf("invalid persisted wallet_addr for user %q: %w", u.ID, err)
		}
		if hrp != expectedPrefix {
			return fmt.Errorf(
				"ADDRESS_PREFIX mismatch: existing user %q has wallet_addr %q (prefix %q), refusing to start with ADDRESS_PREFIX=%q",
				u.ID, u.WalletAddr, hrp, expectedPrefix,
			)
		}
	}

	if strings.TrimSpace(bootstrapKeyFile) != "" {
		if b, readErr := os.ReadFile(bootstrapKeyFile); readErr == nil {
			var kf BootstrapKeyFile
			if jErr := json.Unmarshal(b, &kf); jErr == nil && strings.TrimSpace(kf.Address) != "" {
				hrp, err := extractBech32HRP(kf.Address)
				if err != nil {
					return fmt.Errorf("invalid address in %s: %w", bootstrapKeyFile, err)
				}
				if hrp != expectedPrefix {
					return fmt.Errorf(
						"ADDRESS_PREFIX mismatch: %s contains address %q (prefix %q), refusing to start with ADDRESS_PREFIX=%q",
						bootstrapKeyFile, kf.Address, hrp, expectedPrefix,
					)
				}
			}
		} else if !errors.Is(readErr, os.ErrNotExist) {
			return fmt.Errorf("read bootstrap key file %s: %w", bootstrapKeyFile, readErr)
		}
	}

	return nil
}

func EnsureChainBootstrapped(
	ctx context.Context,
	cfg Config,
	store *Store,
	chain ChainClient,
	masterKey []byte,
) (*BootstrapState, error) {
	expectedPrefix := cfg.AddressPrefix
	if expectedPrefix == "" {
		expectedPrefix = ActiveAddressPrefix()
	}
	if err := appparams.ValidateAddressPrefix(expectedPrefix); err != nil {
		return nil, err
	}
	if err := VerifyPersistedAddressPrefix(ctx, expectedPrefix, cfg.BootstrapKeyFile, store); err != nil {
		return nil, err
	}
	if err := InitBech32ConfigWithPrefix(expectedPrefix); err != nil {
		return nil, err
	}

	treasuryPriv, treasuryAddr, err := loadOrImportTreasuryKey(ctx, cfg, expectedPrefix, store, masterKey)
	if err != nil {
		return nil, fmt.Errorf("load treasury key: %w", err)
	}

	if err := waitNodeReady(ctx, chain, 60*time.Second); err != nil {
		return nil, fmt.Errorf("wait node ready: %w", err)
	}

	contractAddr, err := store.GetSetting(ctx, "contract_addr")
	if err != nil {
		return nil, err
	}
	if contractAddr == "" {
		if _, statErr := os.Stat(cfg.WasmPath); statErr != nil {
			return nil, fmt.Errorf("family_core.wasm not found at %s: %w", cfg.WasmPath, statErr)
		}
		wasmBytes, readErr := os.ReadFile(cfg.WasmPath)
		if readErr != nil {
			return nil, fmt.Errorf("read wasm %s: %w", cfg.WasmPath, readErr)
		}

		storeMsg := &wasmtypes.MsgStoreCode{
			Sender:       treasuryAddr,
			WASMByteCode: wasmBytes,
		}
		storeRes, err := chain.BroadcastMsgs(ctx, treasuryPriv, "store family-core", storeMsg)
		if err != nil {
			return nil, fmt.Errorf("store family-core wasm: %w", err)
		}
		codeID, err := extractEventUint64(storeRes.Events, "store_code", "code_id")
		if err != nil {
			return nil, fmt.Errorf("extract code_id: %w", err)
		}

		initPayload, _ := json.Marshal(map[string]any{
			"rub_denom":          DefaultRubDenom,
			"bonus_denom":        DefaultBonusDenom,
			"urub_per_bonus_num": 1000,
			"bonus_den":          1,
			"min_convert_ubonus": "1",
			"initial_parents":    []string{treasuryAddr},
			"initial_children":   []string{},
		})
		instMsg := &wasmtypes.MsgInstantiateContract{
			Sender: treasuryAddr,
			Admin:  treasuryAddr,
			CodeID: codeID,
			Label:  "family-core-v1",
			Msg:    initPayload,
		}
		instRes, err := chain.BroadcastMsgs(ctx, treasuryPriv, "instantiate family-core", instMsg)
		if err != nil {
			return nil, fmt.Errorf("instantiate family-core: %w", err)
		}
		contractAddr, err = extractEventString(instRes.Events, "instantiate", "_contract_address")
		if err != nil {
			return nil, fmt.Errorf("extract contract address: %w", err)
		}
		if hrp, hErr := extractBech32HRP(contractAddr); hErr != nil {
			return nil, fmt.Errorf("invalid instantiated contract address %q: %w", contractAddr, hErr)
		} else if hrp != expectedPrefix {
			return nil, fmt.Errorf(
				"ADDRESS_PREFIX mismatch: chain instantiated contract %q (prefix %q), expected ADDRESS_PREFIX=%q",
				contractAddr, hrp, expectedPrefix,
			)
		}

		if err := store.SetSetting(ctx, "code_id", strconv.FormatUint(codeID, 10)); err != nil {
			return nil, err
		}
		if err := store.SetSetting(ctx, "contract_addr", contractAddr); err != nil {
			return nil, err
		}
		log.Printf("bootstrap: instantiated family-core at %s (code_id=%d)", contractAddr, codeID)
	}

	if err := store.SetSetting(ctx, "address_prefix", expectedPrefix); err != nil {
		return nil, fmt.Errorf("save address_prefix setting: %w", err)
	}

	return &BootstrapState{
		TreasuryPriv: treasuryPriv,
		TreasuryAddr: treasuryAddr,
		ContractAddr: contractAddr,
	}, nil
}

func loadOrImportTreasuryKey(ctx context.Context, cfg Config, expectedPrefix string, store *Store, masterKey []byte) (*secp256k1.PrivKey, string, error) {
	encHex, err := store.GetSetting(ctx, "treasury_enc_key")
	if err != nil {
		return nil, "", err
	}
	nonceHex, err := store.GetSetting(ctx, "treasury_enc_nonce")
	if err != nil {
		return nil, "", err
	}
	if encHex != "" && nonceHex != "" {
		ct, err1 := hex.DecodeString(encHex)
		nonce, err2 := hex.DecodeString(nonceHex)
		if err1 == nil && err2 == nil {
			raw, decErr := DecryptKey(masterKey, ct, nonce)
			if decErr == nil && len(raw) == 32 {
				priv := &secp256k1.PrivKey{Key: raw}
				addr := sdk.AccAddress(priv.PubKey().Address()).String()
				if savedAddr, sErr := store.GetSetting(ctx, "treasury_addr"); sErr == nil && savedAddr != "" && savedAddr != addr {
					return nil, "", fmt.Errorf("treasury address mismatch: stored %q != derived %q (ADDRESS_PREFIX=%q)", savedAddr, addr, expectedPrefix)
				}
				return priv, addr, nil
			}
		}
	}

	privHex := cfg.BootstrapPrivHex
	bootstrapFileAddr := ""
	if privHex == "" && cfg.BootstrapKeyFile != "" {
		deadline := time.Now().Add(30 * time.Second)
		for {
			b, readErr := os.ReadFile(cfg.BootstrapKeyFile)
			if readErr == nil {
				var kf BootstrapKeyFile
				if jErr := json.Unmarshal(b, &kf); jErr == nil && kf.PrivKeyHex != "" {
					privHex = kf.PrivKeyHex
					bootstrapFileAddr = strings.TrimSpace(kf.Address)
					break
				}
				trimmed := strings.TrimSpace(string(b))
				if len(trimmed) == 64 {
					privHex = trimmed
					break
				}
			}
			if time.Now().After(deadline) {
				return nil, "", fmt.Errorf("read bootstrap key file %s: %w", cfg.BootstrapKeyFile, readErr)
			}
			select {
			case <-ctx.Done():
				return nil, "", ctx.Err()
			case <-time.After(500 * time.Millisecond):
			}
		}
	}
	if privHex == "" {
		return nil, "", errors.New("neither BOOTSTRAP_PRIV_KEY_HEX nor BOOTSTRAP_KEY_FILE provided")
	}

	priv, addr, err := PrivKeyFromHex(privHex)
	if err != nil {
		return nil, "", err
	}
	if bootstrapFileAddr != "" {
		hrp, hErr := extractBech32HRP(bootstrapFileAddr)
		if hErr != nil {
			return nil, "", fmt.Errorf("invalid address in %s: %w", cfg.BootstrapKeyFile, hErr)
		}
		if hrp != expectedPrefix {
			return nil, "", fmt.Errorf(
				"ADDRESS_PREFIX mismatch: %s has address %q (prefix %q), refusing to start with ADDRESS_PREFIX=%q",
				cfg.BootstrapKeyFile, bootstrapFileAddr, hrp, expectedPrefix,
			)
		}
		if bootstrapFileAddr != addr {
			return nil, "", fmt.Errorf(
				"bootstrap treasury key mismatch: %s address %q does not match derived address %q",
				cfg.BootstrapKeyFile, bootstrapFileAddr, addr,
			)
		}
	}
	ct, nonce, err := EncryptKey(masterKey, priv.Key)
	if err != nil {
		return nil, "", err
	}
	if err := store.SetSetting(ctx, "treasury_addr", addr); err != nil {
		return nil, "", err
	}
	if err := store.SetSetting(ctx, "treasury_enc_key", hex.EncodeToString(ct)); err != nil {
		return nil, "", err
	}
	if err := store.SetSetting(ctx, "treasury_enc_nonce", hex.EncodeToString(nonce)); err != nil {
		return nil, "", err
	}
	return priv, addr, nil
}

func waitNodeReady(ctx context.Context, chain ChainClient, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	var lastErr error
	for {
		st, err := chain.Status(ctx)
		if err == nil && st.LatestBlockHeight > 0 && !st.CatchingUp {
			return nil
		}
		lastErr = err
		if time.Now().After(deadline) {
			return fmt.Errorf("node not ready after %s: %v", timeout, lastErr)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(500 * time.Millisecond):
		}
	}
}

type CurrencyPreset struct {
	Denom   string
	Symbol  string
	Name    string
	Decimal uint64
}

var KnownCurrencies = []CurrencyPreset{
	{Denom: DefaultRubDenom, Symbol: "RUB", Name: "Family Ruble", Decimal: 2},
	{Denom: "uusd", Symbol: "USD", Name: "US Dollar", Decimal: 2},
	{Denom: "ueur", Symbol: "EUR", Name: "Euro", Decimal: 2},
	{Denom: DefaultBonusDenom, Symbol: "BONUS", Name: "Family Bonus", Decimal: 0},
}

func LookupCurrencyPreset(denomOrSymbol string) (CurrencyPreset, bool) {
	key := strings.ToLower(strings.TrimSpace(denomOrSymbol))
	for _, p := range KnownCurrencies {
		if strings.ToLower(p.Denom) == key || strings.ToLower(p.Symbol) == key {
			return p, true
		}
	}
	return CurrencyPreset{}, false
}

func ensureToken(
	ctx context.Context,
	chain ChainClient,
	treasuryPriv *secp256k1.PrivKey,
	treasuryAddr string,
	name, symbol, tokenID string,
	decimal uint64,
	initialSupply int64,
) error {
	exists, err := chain.TokenExists(ctx, tokenID)
	if err != nil {
		return err
	}
	if exists {
		return nil
	}
	var msgs []sdk.Msg
	if initialSupply <= 0 {
		msgs = []sdk.Msg{
			tokentypes.NewMsgCreateToken(treasuryAddr, name, symbol, "", math.NewInt(1), decimal, true, true),
			tokentypes.NewMsgBurn(treasuryAddr, tokenID, math.NewInt(1)),
		}
	} else {
		msgs = []sdk.Msg{
			tokentypes.NewMsgCreateToken(treasuryAddr, name, symbol, "", math.NewInt(initialSupply), decimal, true, true),
		}
	}
	if _, err := chain.BroadcastMsgs(ctx, treasuryPriv, "create token "+symbol, msgs...); err != nil {
		if exists2, _ := chain.TokenExists(ctx, tokenID); exists2 {
			return nil
		}
		return err
	}
	log.Printf("bootstrap: created token %s (%s, decimal=%d)", symbol, tokenID, decimal)
	return nil
}

func ensureCurrencyToken(
	ctx context.Context,
	chain ChainClient,
	treasuryPriv *secp256k1.PrivKey,
	treasuryAddr string,
	denom string,
) error {
	preset, ok := LookupCurrencyPreset(denom)
	if !ok {
		return fmt.Errorf("unsupported currency denom: %s", denom)
	}
	return ensureToken(ctx, chain, treasuryPriv, treasuryAddr, preset.Name, preset.Symbol, preset.Denom, preset.Decimal, 0)
}

func extractEventString(events []TxEvent, evType, attrKey string) (string, error) {
	for _, ev := range events {
		if ev.Type == evType {
			if v, ok := ev.Attributes[attrKey]; ok && v != "" {
				return v, nil
			}
		}
	}
	return "", fmt.Errorf("event %s.%s not found", evType, attrKey)
}

func extractEventUint64(events []TxEvent, evType, attrKey string) (uint64, error) {
	s, err := extractEventString(events, evType, attrKey)
	if err != nil {
		return 0, err
	}
	return strconv.ParseUint(s, 10, 64)
}

func ActivateAndRegisterWallet(
	ctx context.Context,
	chain ChainClient,
	boot *BootstrapState,
	walletAddr string,
	role string,
) error {
	if boot == nil || boot.TreasuryPriv == nil {
		return errors.New("chain bootstrap state unavailable")
	}
	contractRole := "child"
	if role == "admin" || role == "parent" {
		contractRole = "parent"
	}

	sendMsg := &banktypes.MsgSend{
		FromAddress: boot.TreasuryAddr,
		ToAddress:   walletAddr,
		Amount:      sdk.NewCoins(sdk.NewInt64Coin("ufct", 1)),
	}
	var msgs []sdk.Msg
	msgs = append(msgs, sendMsg)

	if boot.ContractAddr != "" {
		regPayload, _ := json.Marshal(map[string]any{
			"register_member": map[string]any{
				"address": walletAddr,
				"role":    contractRole,
			},
		})
		msgs = append(msgs, &wasmtypes.MsgExecuteContract{
			Sender:   boot.TreasuryAddr,
			Contract: boot.ContractAddr,
			Msg:      regPayload,
		})
	}

	_, err := chain.BroadcastMsgs(ctx, boot.TreasuryPriv, "activate wallet "+walletAddr, msgs...)
	return err
}
