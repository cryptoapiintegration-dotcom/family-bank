package familyapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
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

	// Pre-scan transfers and created tokens in this tx so we can resolve real recipients/senders
	// and suppress the technical 1-unit burn paired with zero-supply MsgCreateToken.
	type transferInfo struct {
		sender    string
		recipient string
		amount    string
		denom     string
	}
	var transfers []transferInfo
	createdTokens := make(map[string]bool)
	burnedOneForToken := make(map[string]bool)
	for _, ev := range events {
		if ev.Type == "transfer" {
			amountStr := ev.Attributes["amount"]
			sender := ev.Attributes["sender"]
			recipient := ev.Attributes["recipient"]
			if amountStr != "" && sender != "" && recipient != "" {
				for _, part := range strings.Split(amountStr, ",") {
					amt, denom := splitCoin(strings.TrimSpace(part))
					if denom != "" {
						transfers = append(transfers, transferInfo{
							sender:    sender,
							recipient: recipient,
							amount:    amt,
							denom:     denom,
						})
					}
				}
			}
		} else if ev.Type == "message" {
			if ev.Attributes["TokenName"] != "" && ev.Attributes["TokenSymbol"] != "" {
				if tid := ev.Attributes["TokenID"]; tid != "" {
					createdTokens[tid] = true
				}
			}
			if ev.Attributes["BurnAmount"] == "1" {
				if tid := ev.Attributes["TokenID"]; tid != "" {
					burnedOneForToken[tid] = true
				}
			}
		}
	}

	findMintRecipient := func(denom, amount, fallback string) string {
		for _, tr := range transfers {
			if tr.denom == denom && tr.amount == amount && tr.recipient != "" {
				return tr.recipient
			}
		}
		return fallback
	}

	findCreateAmountAndRecipient := func(denom, owner string) (string, string) {
		if burnedOneForToken[denom] {
			return "0", owner
		}
		amt := "0"
		recipient := owner
		for _, tr := range transfers {
			if tr.denom == denom {
				if amt == "0" && tr.amount != "" {
					amt = tr.amount
				}
				if tr.sender == owner && tr.recipient != "" {
					recipient = tr.recipient
				}
			}
		}
		return amt, recipient
	}

	findBurnSender := func(denom, amount, owner string) string {
		for _, tr := range transfers {
			if tr.denom == denom && tr.amount == amount && tr.recipient == owner && tr.sender != "" && tr.sender != owner {
				return tr.sender
			}
		}
		return owner
	}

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
		case "wasm-bonus_awarded":
			hasDomainEvent = true
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "bonus_reward",
				SenderAddr:    firstNonEmpty(ev.Attributes["sender"], ev.Attributes["_contract_address"]),
				RecipientAddr: ev.Attributes["child"],
				Denom:         DefaultBonusDenom,
				AmountRaw:     ev.Attributes["amount_ubonus"],
				OnchainMemo:   firstNonEmpty(ev.Attributes["reason"], memo),
			})
			evIdx++
		case "wasm-task_approved":
			hasDomainEvent = true
			taskMemo := strings.TrimSpace(memo)
			if taskMemo == "" || taskMemo == "approve_task" {
				if title := strings.TrimSpace(ev.Attributes["title"]); title != "" {
					taskMemo = "Награда за задание: " + title
				} else {
					taskMemo = "Награда за задание"
				}
			}
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "task_reward",
				SenderAddr:    firstNonEmpty(ev.Attributes["approver"], ev.Attributes["_contract_address"]),
				RecipientAddr: ev.Attributes["assignee"],
				Denom:         firstNonEmpty(ev.Attributes["reward_denom"], DefaultBonusDenom),
				AmountRaw:     firstNonEmpty(ev.Attributes["reward_amount"], ev.Attributes["reward_ubonus"]),
				OnchainMemo:   taskMemo,
			})
			evIdx++
		case "wasm-conversion_rate_updated":
			hasDomainEvent = true
			denom := firstNonEmpty(ev.Attributes["denom"], DefaultRubDenom)
			num := firstNonEmpty(ev.Attributes["amount_per_bonus_num"], ev.Attributes["urub_per_bonus_num"])
			den := firstNonEmpty(ev.Attributes["bonus_den"], "1")
			minConv := firstNonEmpty(ev.Attributes["min_convert_ubonus"], "1")
			rateMemo := firstNonEmpty(memo, fmt.Sprintf("Курс %s: %s за %s ★ (мин. %s ★)", denom, num, den, minConv))
			out = append(out, TxLedgerEntry{
				TxHash:        txHash,
				MsgIndex:      0,
				EventIndex:    evIdx,
				Height:        height,
				BlockHash:     blockHash,
				BlockTimeUTC:  blockTime,
				OpKind:        "rate_update",
				SenderAddr:    firstNonEmpty(ev.Attributes["sender"], "treasury"),
				RecipientAddr: ev.Attributes["_contract_address"],
				Denom:         denom,
				AmountRaw:     num,
				OnchainMemo:   rateMemo,
			})
			evIdx++
		case "wasm-bonus_converted":
			hasDomainEvent = true
			targetDenom := firstNonEmpty(ev.Attributes["target_denom"], DefaultRubDenom)
			amountOut := firstNonEmpty(ev.Attributes["amount_out"], ev.Attributes["urub_out"])
			burned := ev.Attributes["bonus_burned"]
			convMemo := memo
			if burned != "" {
				desc := fmt.Sprintf("Конвертация %s ★ → %s", burned, targetDenom)
				if convMemo == "" || convMemo == "convert bonus" {
					convMemo = desc
				}
			}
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
				Denom:         targetDenom,
				AmountRaw:     amountOut,
				OnchainMemo:   convMemo,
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
				denom := firstNonEmpty(ev.Attributes["TokenID"], DefaultRubDenom)
				recipient := findMintRecipient(denom, mintAmt, ev.Attributes["Owner"])
				out = append(out, TxLedgerEntry{
					TxHash:        txHash,
					MsgIndex:      0,
					EventIndex:    evIdx,
					Height:        height,
					BlockHash:     blockHash,
					BlockTimeUTC:  blockTime,
					OpKind:        "emission",
					SenderAddr:    "treasury",
					RecipientAddr: recipient,
					Denom:         denom,
					AmountRaw:     mintAmt,
					OnchainMemo:   memo,
				})
				evIdx++
			} else if burnAmt := ev.Attributes["BurnAmount"]; burnAmt != "" {
				denom := firstNonEmpty(ev.Attributes["TokenID"], DefaultRubDenom)
				if createdTokens[denom] && burnAmt == "1" {
					// Suppress technical 1-unit burn paired with zero-supply MsgCreateToken.
					hasDomainEvent = true
					continue
				}
				hasDomainEvent = true
				sender := findBurnSender(denom, burnAmt, ev.Attributes["Owner"])
				out = append(out, TxLedgerEntry{
					TxHash:        txHash,
					MsgIndex:      0,
					EventIndex:    evIdx,
					Height:        height,
					BlockHash:     blockHash,
					BlockTimeUTC:  blockTime,
					OpKind:        "burn",
					SenderAddr:    sender,
					RecipientAddr: "burned",
					Denom:         denom,
					AmountRaw:     burnAmt,
					OnchainMemo:   memo,
				})
				evIdx++
			} else if ev.Attributes["TokenName"] != "" && ev.Attributes["TokenSymbol"] != "" {
				hasDomainEvent = true
				denom := firstNonEmpty(ev.Attributes["TokenID"], DefaultRubDenom)
				owner := ev.Attributes["Owner"]
				amt, recipient := findCreateAmountAndRecipient(denom, owner)
				createMemo := firstNonEmpty(memo, fmt.Sprintf("Выпуск валюты %s (%s)", ev.Attributes["TokenSymbol"], ev.Attributes["TokenName"]))
				out = append(out, TxLedgerEntry{
					TxHash:        txHash,
					MsgIndex:      0,
					EventIndex:    evIdx,
					Height:        height,
					BlockHash:     blockHash,
					BlockTimeUTC:  blockTime,
					OpKind:        "currency_create",
					SenderAddr:    "treasury",
					RecipientAddr: recipient,
					Denom:         denom,
					AmountRaw:     amt,
					OnchainMemo:   createMemo,
				})
				evIdx++
			}
		}
	}

	if hasDomainEvent {
		return out
	}

	for _, tr := range transfers {
		if tr.denom == "" || tr.denom == "ufct" {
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
			SenderAddr:    tr.sender,
			RecipientAddr: tr.recipient,
			Denom:         tr.denom,
			AmountRaw:     tr.amount,
			OnchainMemo:   memo,
		})
		evIdx++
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
