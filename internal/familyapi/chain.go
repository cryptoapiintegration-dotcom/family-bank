package familyapi

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	wasmtypes "github.com/CosmWasm/wasmd/x/wasm/types"
	codectypes "github.com/cosmos/cosmos-sdk/codec/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	txtypes "github.com/cosmos/cosmos-sdk/types/tx"
	"github.com/cosmos/cosmos-sdk/types/tx/signing"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	gogoproto "github.com/cosmos/gogoproto/proto"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

type NodeStatus struct {
	ChainID           string    `json:"chain_id"`
	LatestBlockHeight int64     `json:"latest_block_height"`
	LatestBlockHash   string    `json:"latest_block_hash"`
	LatestBlockTime   time.Time `json:"latest_block_time"`
	CatchingUp        bool      `json:"catching_up"`
}

type TxResult struct {
	TxHash string    `json:"tx_hash"`
	Height int64     `json:"height"`
	Code   uint32    `json:"code"`
	RawLog string    `json:"raw_log"`
	Events []TxEvent `json:"events"`
	Time   time.Time `json:"time"`
}

type TxEvent struct {
	Type       string            `json:"type"`
	Attributes map[string]string `json:"attributes"`
}

type BlockData struct {
	Height    int64
	BlockHash string
	BlockTime time.Time
	Txs       [][]byte
}

type BlockTxResult struct {
	Code   uint32
	Events []TxEvent
}

type BlockResults struct {
	Height    int64
	TxResults []BlockTxResult
}

type TokenInfo struct {
	TokenID     string `json:"token_id"`
	Name        string `json:"name"`
	Symbol      string `json:"symbol"`
	Decimal     uint64 `json:"decimal"`
	Mintable    bool   `json:"mintable"`
	Burnable    bool   `json:"burnable"`
	Owner       string `json:"owner"`
	OwnerHex    string `json:"owner_hex,omitempty"`
	TotalSupply int64  `json:"total_supply"`
}

type ChainClient interface {
	Status(ctx context.Context) (*NodeStatus, error)
	Balances(ctx context.Context, addr string) (map[string]int64, error)
	TotalSupply(ctx context.Context, denom string) (int64, error)
	TokenExists(ctx context.Context, tokenID string) (bool, error)
	ListTokens(ctx context.Context) ([]TokenInfo, error)
	ListTokenDenoms(ctx context.Context) ([]string, error)
	BroadcastMsgs(ctx context.Context, priv *secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error)
	BroadcastMultiSignerMsgs(ctx context.Context, signers []*secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error)
	SmartQuery(ctx context.Context, contractAddr string, queryObj any, out any) error
	GetBlock(ctx context.Context, height int64) (*BlockData, error)
	GetBlockResults(ctx context.Context, height int64) (*BlockResults, error)
	EnsureFreshClock(ctx context.Context, contractAddr string, signer *secp256k1.PrivKey) error
}

type HTTPChainClient struct {
	chainID string
	rpcURL  string
	restURL string
	http    *http.Client

	mu     sync.Mutex
	addrMu map[string]*sync.Mutex
}

func NewHTTPChainClient(chainID, rpcURL, restURL string) *HTTPChainClient {
	InitBech32Config()
	return &HTTPChainClient{
		chainID: chainID,
		rpcURL:  strings.TrimRight(rpcURL, "/"),
		restURL: strings.TrimRight(restURL, "/"),
		http:    &http.Client{Timeout: 20 * time.Second},
		addrMu:  make(map[string]*sync.Mutex),
	}
}

func (c *HTTPChainClient) lockAddr(addr string) func() {
	c.mu.Lock()
	m, ok := c.addrMu[addr]
	if !ok {
		m = &sync.Mutex{}
		c.addrMu[addr] = m
	}
	c.mu.Unlock()
	m.Lock()
	return m.Unlock
}

func (c *HTTPChainClient) getJSON(ctx context.Context, fullURL string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fullURL, nil)
	if err != nil {
		return err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode >= 400 {
		return fmt.Errorf("GET %s: status %d: %s", fullURL, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return json.Unmarshal(body, out)
}

func (c *HTTPChainClient) Status(ctx context.Context) (*NodeStatus, error) {
	var raw struct {
		Result struct {
			NodeInfo struct {
				Network string `json:"network"`
			} `json:"node_info"`
			SyncInfo struct {
				LatestBlockHash   string `json:"latest_block_hash"`
				LatestBlockHeight string `json:"latest_block_height"`
				LatestBlockTime   string `json:"latest_block_time"`
				CatchingUp        bool   `json:"catching_up"`
			} `json:"sync_info"`
		} `json:"result"`
	}
	if err := c.getJSON(ctx, c.rpcURL+"/status", &raw); err != nil {
		return nil, err
	}
	h, _ := strconv.ParseInt(raw.Result.SyncInfo.LatestBlockHeight, 10, 64)
	bt, _ := time.Parse(time.RFC3339Nano, raw.Result.SyncInfo.LatestBlockTime)
	return &NodeStatus{
		ChainID:           raw.Result.NodeInfo.Network,
		LatestBlockHeight: h,
		LatestBlockHash:   raw.Result.SyncInfo.LatestBlockHash,
		LatestBlockTime:   bt.UTC(),
		CatchingUp:        raw.Result.SyncInfo.CatchingUp,
	}, nil
}

func (c *HTTPChainClient) Balances(ctx context.Context, addr string) (map[string]int64, error) {
	var raw struct {
		Balances []struct {
			Denom  string `json:"denom"`
			Amount string `json:"amount"`
		} `json:"balances"`
	}
	if err := c.getJSON(ctx, c.restURL+"/cosmos/bank/v1beta1/balances/"+url.PathEscape(addr), &raw); err != nil {
		return nil, err
	}
	res := make(map[string]int64, len(raw.Balances))
	for _, b := range raw.Balances {
		if v, err := strconv.ParseInt(b.Amount, 10, 64); err == nil {
			res[b.Denom] = v
		}
	}
	return res, nil
}

func (c *HTTPChainClient) TotalSupply(ctx context.Context, denom string) (int64, error) {
	var raw struct {
		Amount struct {
			Denom  string `json:"denom"`
			Amount string `json:"amount"`
		} `json:"amount"`
	}
	err := c.getJSON(ctx, c.restURL+"/cosmos/bank/v1beta1/supply/by_denom?denom="+url.QueryEscape(denom), &raw)
	if err != nil {
		return 0, err
	}
	if raw.Amount.Amount == "" {
		return 0, nil
	}
	return strconv.ParseInt(raw.Amount.Amount, 10, 64)
}

func (c *HTTPChainClient) TokenExists(ctx context.Context, tokenID string) (bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.restURL+"/firmachain/firmachain/token/tokenData/"+url.PathEscape(tokenID), nil)
	if err != nil {
		return false, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusNotFound {
		return false, nil
	}
	if resp.StatusCode == http.StatusBadRequest && strings.Contains(strings.ToLower(string(body)), "not found") {
		return false, nil
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return true, nil
	}
	return false, fmt.Errorf("token check %s returned status %d: %s", tokenID, resp.StatusCode, strings.TrimSpace(string(body)))
}

func parseFlexibleUint64(raw json.RawMessage) uint64 {
	if len(raw) == 0 {
		return 0
	}
	var u uint64
	if err := json.Unmarshal(raw, &u); err == nil {
		return u
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		if parsed, pErr := strconv.ParseUint(strings.TrimSpace(s), 10, 64); pErr == nil {
			return parsed
		}
	}
	return 0
}

func (c *HTTPChainClient) ListTokens(ctx context.Context) ([]TokenInfo, error) {
	var raw struct {
		TokenData []struct {
			TokenID  string          `json:"tokenID"`
			Name     string          `json:"name"`
			Symbol   string          `json:"symbol"`
			Decimal  json.RawMessage `json:"decimal"`
			Mintable bool            `json:"mintable"`
			Burnable bool            `json:"burnable"`
			Owner    string          `json:"owner"`
		} `json:"tokenData"`
	}
	if err := c.getJSON(ctx, c.restURL+"/firmachain/firmachain/token/tokenData?pagination.limit=200", &raw); err != nil {
		return nil, err
	}
	out := make([]TokenInfo, 0, len(raw.TokenData))
	for _, td := range raw.TokenData {
		supply, err := c.TotalSupply(ctx, td.TokenID)
		if err != nil {
			return nil, fmt.Errorf("supply for %s: %w", td.TokenID, err)
		}
		out = append(out, TokenInfo{
			TokenID:     td.TokenID,
			Name:        td.Name,
			Symbol:      td.Symbol,
			Decimal:     parseFlexibleUint64(td.Decimal),
			Mintable:    td.Mintable,
			Burnable:    td.Burnable,
			Owner:       td.Owner,
			TotalSupply: supply,
		})
	}
	return out, nil
}

func (c *HTTPChainClient) ListTokenDenoms(ctx context.Context) ([]string, error) {
	var raw struct {
		TokenData []struct {
			TokenID string `json:"tokenID"`
		} `json:"tokenData"`
	}
	if err := c.getJSON(ctx, c.restURL+"/firmachain/firmachain/token/tokenData?pagination.limit=200", &raw); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(raw.TokenData))
	for _, td := range raw.TokenData {
		d := strings.ToLower(strings.TrimSpace(td.TokenID))
		if d == "" || d == "ufct" {
			continue
		}
		out = append(out, d)
	}
	return out, nil
}

func (c *HTTPChainClient) getAccountNumbers(ctx context.Context, addr string) (accNum uint64, seq uint64, err error) {
	var raw struct {
		Account struct {
			AccountNumber string `json:"account_number"`
			Sequence      string `json:"sequence"`
			BaseAccount   *struct {
				AccountNumber string `json:"account_number"`
				Sequence      string `json:"sequence"`
			} `json:"base_account"`
		} `json:"account"`
	}
	if err := c.getJSON(ctx, c.restURL+"/cosmos/auth/v1beta1/accounts/"+url.PathEscape(addr), &raw); err != nil {
		return 0, 0, err
	}
	anStr := raw.Account.AccountNumber
	sqStr := raw.Account.Sequence
	if raw.Account.BaseAccount != nil {
		if anStr == "" {
			anStr = raw.Account.BaseAccount.AccountNumber
		}
		if sqStr == "" {
			sqStr = raw.Account.BaseAccount.Sequence
		}
	}
	accNum, _ = strconv.ParseUint(anStr, 10, 64)
	seq, _ = strconv.ParseUint(sqStr, 10, 64)
	return accNum, seq, nil
}

func (c *HTTPChainClient) BroadcastMsgs(ctx context.Context, priv *secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error) {
	if priv == nil {
		return nil, errors.New("nil private key")
	}
	return c.BroadcastMultiSignerMsgs(ctx, []*secp256k1.PrivKey{priv}, memo, msgs...)
}

func (c *HTTPChainClient) BroadcastMultiSignerMsgs(ctx context.Context, signers []*secp256k1.PrivKey, memo string, msgs ...sdk.Msg) (*TxResult, error) {
	if len(signers) == 0 {
		return nil, errors.New("no signers provided")
	}
	InitBech32Config()

	type uniqueSigner struct {
		priv *secp256k1.PrivKey
		addr string
	}
	seen := make(map[string]struct{}, len(signers))
	ordered := make([]uniqueSigner, 0, len(signers))
	lockOrder := make([]string, 0, len(signers))
	for _, priv := range signers {
		if priv == nil {
			return nil, errors.New("nil private key")
		}
		addr := sdk.AccAddress(priv.PubKey().Address()).String()
		if _, ok := seen[addr]; ok {
			continue
		}
		seen[addr] = struct{}{}
		ordered = append(ordered, uniqueSigner{priv: priv, addr: addr})
		lockOrder = append(lockOrder, addr)
	}
	sort.Strings(lockOrder)
	unlocks := make([]func(), 0, len(lockOrder))
	for _, addr := range lockOrder {
		unlocks = append(unlocks, c.lockAddr(addr))
	}
	defer func() {
		for i := len(unlocks) - 1; i >= 0; i-- {
			unlocks[i]()
		}
	}()

	accNums := make([]uint64, len(ordered))
	signerInfos := make([]*txtypes.SignerInfo, 0, len(ordered))
	for i, s := range ordered {
		accNum, seq, err := c.getAccountNumbers(ctx, s.addr)
		if err != nil {
			return nil, fmt.Errorf("query account %s: %w", s.addr, err)
		}
		accNums[i] = accNum
		pubAny, err := codectypes.NewAnyWithValue(s.priv.PubKey())
		if err != nil {
			return nil, fmt.Errorf("pack pubkey: %w", err)
		}
		signerInfos = append(signerInfos, &txtypes.SignerInfo{
			PublicKey: pubAny,
			ModeInfo: &txtypes.ModeInfo{
				Sum: &txtypes.ModeInfo_Single_{
					Single: &txtypes.ModeInfo_Single{Mode: signing.SignMode_SIGN_MODE_DIRECT},
				},
			},
			Sequence: seq,
		})
	}

	anyMsgs := make([]*codectypes.Any, 0, len(msgs))
	var gasLimit uint64 = 300_000
	for _, m := range msgs {
		if _, ok := m.(*wasmtypes.MsgStoreCode); ok {
			gasLimit = 8_000_000
		} else if _, ok := m.(*wasmtypes.MsgInstantiateContract); ok && gasLimit < 1_500_000 {
			gasLimit = 1_500_000
		} else if _, ok := m.(*wasmtypes.MsgExecuteContract); ok && gasLimit < 1_000_000 {
			gasLimit = 1_000_000
		}
		a, err := codectypes.NewAnyWithValue(m)
		if err != nil {
			return nil, fmt.Errorf("pack msg %T: %w", m, err)
		}
		anyMsgs = append(anyMsgs, a)
	}

	txBody := &txtypes.TxBody{
		Messages: anyMsgs,
		Memo:     memo,
	}
	bodyBytes, err := gogoproto.Marshal(txBody)
	if err != nil {
		return nil, fmt.Errorf("marshal tx body: %w", err)
	}

	authInfo := &txtypes.AuthInfo{
		SignerInfos: signerInfos,
		Fee: &txtypes.Fee{
			Amount:   sdk.NewCoins(),
			GasLimit: gasLimit,
		},
	}
	authInfoBytes, err := gogoproto.Marshal(authInfo)
	if err != nil {
		return nil, fmt.Errorf("marshal auth info: %w", err)
	}

	sigs := make([][]byte, 0, len(ordered))
	for i, s := range ordered {
		signDoc := &txtypes.SignDoc{
			BodyBytes:     bodyBytes,
			AuthInfoBytes: authInfoBytes,
			ChainId:       c.chainID,
			AccountNumber: accNums[i],
		}
		signBytes, err := gogoproto.Marshal(signDoc)
		if err != nil {
			return nil, fmt.Errorf("marshal sign doc: %w", err)
		}
		sig, err := s.priv.Sign(signBytes)
		if err != nil {
			return nil, fmt.Errorf("sign tx: %w", err)
		}
		sigs = append(sigs, sig)
	}

	txRaw := &txtypes.TxRaw{
		BodyBytes:     bodyBytes,
		AuthInfoBytes: authInfoBytes,
		Signatures:    sigs,
	}
	txBytes, err := gogoproto.Marshal(txRaw)
	if err != nil {
		return nil, fmt.Errorf("marshal tx raw: %w", err)
	}

	payload, _ := json.Marshal(map[string]any{
		"tx_bytes": base64.StdEncoding.EncodeToString(txBytes),
		"mode":     "BROADCAST_MODE_SYNC",
	})

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.restURL+"/cosmos/tx/v1beta1/txs", bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		return nil, fmt.Errorf("broadcast status %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}

	var bResp struct {
		TxResponse struct {
			TxHash string `json:"txhash"`
			Code   uint32 `json:"code"`
			RawLog string `json:"raw_log"`
		} `json:"tx_response"`
	}
	if err := json.Unmarshal(respBody, &bResp); err != nil {
		return nil, fmt.Errorf("parse broadcast response: %w", err)
	}
	if bResp.TxResponse.Code != 0 {
		return nil, fmt.Errorf("tx check failed (code %d): %s", bResp.TxResponse.Code, bResp.TxResponse.RawLog)
	}
	if bResp.TxResponse.TxHash == "" {
		return nil, errors.New("empty txhash from broadcast")
	}

	return c.waitForTx(ctx, bResp.TxResponse.TxHash)
}

func (c *HTTPChainClient) waitForTx(ctx context.Context, txHash string) (*TxResult, error) {
	deadline := time.Now().Add(25 * time.Second)
	for {
		var raw struct {
			TxResponse struct {
				TxHash    string `json:"txhash"`
				Height    string `json:"height"`
				Code      uint32 `json:"code"`
				RawLog    string `json:"raw_log"`
				Timestamp string `json:"timestamp"`
				Events    []struct {
					Type       string `json:"type"`
					Attributes []struct {
						Key   string `json:"key"`
						Value string `json:"value"`
					} `json:"attributes"`
				} `json:"events"`
			} `json:"tx_response"`
		}
		err := c.getJSON(ctx, c.restURL+"/cosmos/tx/v1beta1/txs/"+url.PathEscape(txHash), &raw)
		if err == nil && raw.TxResponse.TxHash != "" {
			h, _ := strconv.ParseInt(raw.TxResponse.Height, 10, 64)
			ts, _ := time.Parse(time.RFC3339Nano, raw.TxResponse.Timestamp)
			evs := make([]TxEvent, 0, len(raw.TxResponse.Events))
			for _, e := range raw.TxResponse.Events {
				attrs := make(map[string]string, len(e.Attributes))
				for _, a := range e.Attributes {
					attrs[a.Key] = a.Value
				}
				evs = append(evs, TxEvent{Type: e.Type, Attributes: attrs})
			}
			res := &TxResult{
				TxHash: raw.TxResponse.TxHash,
				Height: h,
				Code:   raw.TxResponse.Code,
				RawLog: raw.TxResponse.RawLog,
				Events: evs,
				Time:   ts.UTC(),
			}
			if res.Code != 0 {
				return res, fmt.Errorf("tx %s failed (code %d): %s", txHash, res.Code, res.RawLog)
			}
			return res, nil
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("timeout waiting for tx %s: %v", txHash, err)
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func (c *HTTPChainClient) SmartQuery(ctx context.Context, contractAddr string, queryObj any, out any) error {
	qBytes, err := json.Marshal(queryObj)
	if err != nil {
		return err
	}
	b64 := base64.StdEncoding.EncodeToString(qBytes)
	var raw struct {
		Data json.RawMessage `json:"data"`
	}
	if err := c.getJSON(ctx, c.restURL+"/cosmwasm/wasm/v1/contract/"+url.PathEscape(contractAddr)+"/smart/"+url.PathEscape(b64), &raw); err != nil {
		return err
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(raw.Data, out)
}

func (c *HTTPChainClient) GetBlock(ctx context.Context, height int64) (*BlockData, error) {
	var raw struct {
		Result struct {
			BlockID struct {
				Hash string `json:"hash"`
			} `json:"block_id"`
			Block struct {
				Header struct {
					Height string `json:"height"`
					Time   string `json:"time"`
				} `json:"header"`
				Data struct {
					Txs []string `json:"txs"`
				} `json:"data"`
			} `json:"block"`
		} `json:"result"`
	}
	if err := c.getJSON(ctx, fmt.Sprintf("%s/block?height=%d", c.rpcURL, height), &raw); err != nil {
		return nil, err
	}
	bt, _ := time.Parse(time.RFC3339Nano, raw.Result.Block.Header.Time)
	txs := make([][]byte, 0, len(raw.Result.Block.Data.Txs))
	for _, b64 := range raw.Result.Block.Data.Txs {
		b, err := base64.StdEncoding.DecodeString(b64)
		if err == nil {
			txs = append(txs, b)
		}
	}
	return &BlockData{
		Height:    height,
		BlockHash: raw.Result.BlockID.Hash,
		BlockTime: bt.UTC(),
		Txs:       txs,
	}, nil
}

func (c *HTTPChainClient) GetBlockResults(ctx context.Context, height int64) (*BlockResults, error) {
	var raw struct {
		Result struct {
			Height     string `json:"height"`
			TxsResults []struct {
				Code   uint32 `json:"code"`
				Events []struct {
					Type       string `json:"type"`
					Attributes []struct {
						Key   string `json:"key"`
						Value string `json:"value"`
					} `json:"attributes"`
				} `json:"events"`
			} `json:"txs_results"`
		} `json:"result"`
	}
	if err := c.getJSON(ctx, fmt.Sprintf("%s/block_results?height=%d", c.rpcURL, height), &raw); err != nil {
		return nil, err
	}
	res := &BlockResults{Height: height}
	for _, tr := range raw.Result.TxsResults {
		btr := BlockTxResult{Code: tr.Code}
		for _, e := range tr.Events {
			attrs := make(map[string]string, len(e.Attributes))
			for _, a := range e.Attributes {
				attrs[a.Key] = a.Value
			}
			btr.Events = append(btr.Events, TxEvent{Type: e.Type, Attributes: attrs})
		}
		res.TxResults = append(res.TxResults, btr)
	}
	return res, nil
}

func (c *HTTPChainClient) EnsureFreshClock(ctx context.Context, contractAddr string, signer *secp256k1.PrivKey) error {
	if contractAddr == "" || signer == nil {
		return nil
	}
	st, err := c.Status(ctx)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	if now.Sub(st.LatestBlockTime) <= 50*time.Second {
		return nil
	}

	signerAddr := sdk.AccAddress(signer.PubKey().Address()).String()
	msg := &wasmtypes.MsgExecuteContract{
		Sender:   signerAddr,
		Contract: contractAddr,
		Msg:      []byte(`{"touch_clock":{}}`),
	}
	if _, err := c.BroadcastMsgs(ctx, signer, "clock_guard", msg); err != nil {
		return fmt.Errorf("touch_clock broadcast: %w", err)
	}

	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		st2, err := c.Status(ctx)
		if err == nil && time.Now().UTC().Sub(st2.LatestBlockTime) <= 55*time.Second {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
	return fmt.Errorf("clock guard timeout: latest block time did not catch up within 15s")
}

var (
	_ sdk.Msg = (*banktypes.MsgSend)(nil)
	_ sdk.Msg = (*tokentypes.MsgCreateToken)(nil)
	_ sdk.Msg = (*tokentypes.MsgMint)(nil)
	_ sdk.Msg = (*tokentypes.MsgBurn)(nil)
	_ sdk.Msg = (*wasmtypes.MsgExecuteContract)(nil)
)
