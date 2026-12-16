package familyapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"strings"
	"sync"

	txtypes "github.com/cosmos/cosmos-sdk/types/tx"
	gogoproto "github.com/cosmos/gogoproto/proto"
)

type Indexer struct {
	store *Store
	chain ChainClient
	mu    sync.Mutex
}

func NewIndexer(store *Store, chain ChainClient) *Indexer {
	return &Indexer{
		store: store,
		chain: chain,
	}
}

func (idx *Indexer) SyncOnce(ctx context.Context) error {
	idx.mu.Lock()
	defer idx.mu.Unlock()

	st, err := idx.chain.Status(ctx)
	if err != nil {
		return err
	}
	cursor, err := idx.store.GetSyncCursor(ctx)
	if err != nil {
		return err
	}

	if st.LatestBlockHeight < cursor.LastIndexedHeight {
		log.Printf("indexer: node height %d < cursor %d, reconciling rollback", st.LatestBlockHeight, cursor.LastIndexedHeight)
		if err := idx.store.ReconcileRollback(ctx, st.LatestBlockHeight); err != nil {
			return err
		}
		cursor.LastIndexedHeight = st.LatestBlockHeight
	}

	if st.LatestBlockHeight <= cursor.LastIndexedHeight {
		return nil
	}

	for h := cursor.LastIndexedHeight + 1; h <= st.LatestBlockHeight; h++ {
		blk, err := idx.chain.GetBlock(ctx, h)
		if err != nil {
			return err
		}
		if len(blk.Txs) == 0 {
			if err := idx.store.SetSyncCursor(ctx, h, blk.BlockHash); err != nil {
				return err
			}
			continue
		}
		res, err := idx.chain.GetBlockResults(ctx, h)
		if err != nil {
			return err
		}

		var entries []TxLedgerEntry
		for i, txBytes := range blk.Txs {
			if i >= len(res.TxResults) || res.TxResults[i].Code != 0 {
				continue
			}
			sum := sha256.Sum256(txBytes)
			txHash := strings.ToUpper(hex.EncodeToString(sum[:]))
			memo := extractTxMemo(txBytes)
			txEntries := classifyEvents(txHash, h, blk.BlockHash, blk.BlockTime.Unix(), memo, res.TxResults[i].Events)
			entries = append(entries, txEntries...)
		}

		if err := idx.store.InsertLedgerEntries(ctx, entries, h, blk.BlockHash); err != nil {
			return err
		}
	}
	return nil
}

func extractTxMemo(txBytes []byte) string {
	var raw txtypes.TxRaw
	if err := gogoproto.Unmarshal(txBytes, &raw); err != nil {
		return ""
	}
	var body txtypes.TxBody
	if err := gogoproto.Unmarshal(raw.BodyBytes, &body); err != nil {
		return ""
	}
	return body.Memo
}

func classifyEvents(txHash string, height int64, blockHash string, blockTime int64, memo string, events []TxEvent) []TxLedgerEntry {
	var out []TxLedgerEntry
	evIdx := 0

	hasDomainEvent := false
	for _, ev := range events {
		switch ev.Type {
		case "wasm-expense_recorded":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "expense",
				SenderAddr:    ev.Attributes["spender"],
				RecipientAddr: "external",
				Denom:         firstNonEmpty(ev.Attributes["denom"], DefaultRubDenom),
				AmountRaw:     ev.Attributes["amount"],
				OnchainMemo:   firstNonEmpty(ev.Attributes["memo"], memo),
			})
			evIdx++
		case "wasm-task_approved":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "task_reward",
				SenderAddr:    ev.Attributes["_contract_address"],
				RecipientAddr: ev.Attributes["assignee"],
				Denom:         DefaultBonusDenom,
				AmountRaw:     ev.Attributes["reward_ubonus"],
				OnchainMemo:   memo,
			})
			evIdx++
		case "wasm-bonus_converted":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "bonus_convert",
				SenderAddr:    ev.Attributes["sender"],
				RecipientAddr: ev.Attributes["sender"],
				Denom:         DefaultRubDenom,
				AmountRaw:     ev.Attributes["urub_out"],
				OnchainMemo:   memo,
			})
			evIdx++
		case "wasm-vault_deposited":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "vault_deposit",
				SenderAddr:    ev.Attributes["sender"],
				RecipientAddr: ev.Attributes["_contract_address"],
				Denom:         DefaultRubDenom,
				AmountRaw:     ev.Attributes["amount"],
				OnchainMemo:   memo,
			})
			evIdx++
		case "wasm-vault_withdrawn":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "vault_withdraw",
				SenderAddr:    ev.Attributes["_contract_address"],
				RecipientAddr: ev.Attributes["owner"],
				Denom:         DefaultRubDenom,
				AmountRaw:     ev.Attributes["amount"],
				OnchainMemo:   memo,
			})
			evIdx++
		case "wasm-interest_payout":
			if amt := ev.Attributes["amount"]; amt != "" && amt != "0" {
				hasDomainEvent = true
				out = append(out, TxLedgerEntry{
					TxHash:        txHash,
					MsgIndex:      0,
					EventIndex:    evIdx,
					Height:        height,
					BlockHash:     blockHash,
					BlockTimeUTC:  blockTime,
					OpKind:        "interest_payout",
					SenderAddr:    ev.Attributes["_contract_address"],
					RecipientAddr: ev.Attributes["owner"],
					Denom:         DefaultRubDenom,
					AmountRaw:     amt,
					OnchainMemo:   memo,
				})
				evIdx++
			}
		case "message":
			if mintAmt := ev.Attributes["MintAmount"]; mintAmt != "" {
				hasDomainEvent = true
				out = append(out, TxLedgerEntry{
					TxHash:        txHash,
					MsgIndex:      0,
					EventIndex:    evIdx,
					Height:        height,
					BlockHash:     blockHash,
					BlockTimeUTC:  blockTime,
					OpKind:        "emission",
					SenderAddr:    "treasury",
					RecipientAddr: ev.Attributes["Owner"],
					Denom:         firstNonEmpty(ev.Attributes["TokenID"], DefaultRubDenom),
					AmountRaw:     mintAmt,
					OnchainMemo:   memo,
				})
				evIdx++
			} else if ev.Attributes["TokenName"] != "" && ev.Attributes["TokenSymbol"] != "" {
				// Token creation bootstrap tx (x/token MsgCreateToken) — do not treat initial 1-unit mint as external transfer.
				hasDomainEvent = true
			}
		}
	}

	if hasDomainEvent {
		return out
	}

	for _, ev := range events {
		if ev.Type != "transfer" {
			continue
		}
		amountStr := ev.Attributes["amount"]
		sender := ev.Attributes["sender"]
		recipient := ev.Attributes["recipient"]
		if amountStr == "" || sender == "" || recipient == "" {
			continue
		}
		for _, part := range strings.Split(amountStr, ",") {
			amt, denom := splitCoin(strings.TrimSpace(part))
			if denom != DefaultRubDenom && denom != DefaultBonusDenom {
				continue
			}
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "transfer",
				SenderAddr:    sender,
				RecipientAddr: recipient,
				Denom:         denom,
				AmountRaw:     amt,
				OnchainMemo:   memo,
			})
			evIdx++
		}
	}
	return out
}

func splitCoin(s string) (amount string, denom string) {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	return s[:i], s[i:]
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}
