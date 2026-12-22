package app

import (
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	wasmtypes "github.com/CosmWasm/wasmd/x/wasm/types"

	appparams "github.com/firmachain/firmachain/app/params"
	tokenmoduletypes "github.com/firmachain/firmachain/x/token/types"
)

const (
	EventTypeAddressCorrelation = "address_correlation"
)

// AddressCorrelationPostDecorator is a read-only PostDecorator that consumes no gas
// and writes nothing to KVStore. On successful FinalizeBlock execution, it emits a
// single supplementary "address_correlation" event mapping 20-byte Bech32 participant
// addresses to their canonical EIP-55 0x... representations without modifying any
// standard Cosmos SDK events.
type AddressCorrelationPostDecorator struct{}

func NewAddressCorrelationPostDecorator() AddressCorrelationPostDecorator {
	return AddressCorrelationPostDecorator{}
}

func (AddressCorrelationPostDecorator) PostHandle(
	ctx sdk.Context,
	tx sdk.Tx,
	simulate bool,
	success bool,
	next sdk.PostHandler,
) (sdk.Context, error) {
	if !simulate && !ctx.IsCheckTx() && !ctx.IsReCheckTx() && success && tx != nil {
		emitAddressCorrelationEvent(ctx, tx)
	}
	if next == nil {
		return ctx, nil
	}
	return next(ctx, tx, simulate, success)
}

func emitAddressCorrelationEvent(ctx sdk.Context, tx sdk.Tx) {
	prefix := sdk.GetConfig().GetBech32AccountAddrPrefix()
	if prefix == "" {
		prefix = appparams.Bech32PrefixAccAddr
	}

	var (
		senders    []string
		recipients []string
		accounts   []string
	)
	seenSender := make(map[string]struct{})
	seenRecipient := make(map[string]struct{})
	seenAccount := make(map[string]struct{})

	addAccount := func(addr string) (string, bool) {
		b32, hexAddr, _, err := appparams.NormalizeAccountAddressForPrefix(addr, prefix)
		if err != nil {
			return "", false
		}
		if _, ok := seenAccount[b32]; !ok {
			seenAccount[b32] = struct{}{}
			accounts = append(accounts, b32)
		}
		return hexAddr, true
	}

	addSender := func(addr string) {
		b32, _, _, err := appparams.NormalizeAccountAddressForPrefix(addr, prefix)
		if err != nil {
			return
		}
		if _, ok := seenSender[b32]; !ok {
			seenSender[b32] = struct{}{}
			senders = append(senders, b32)
		}
		_, _ = addAccount(b32)
	}

	addRecipient := func(addr string) {
		b32, _, _, err := appparams.NormalizeAccountAddressForPrefix(addr, prefix)
		if err != nil {
			return
		}
		if _, ok := seenRecipient[b32]; !ok {
			seenRecipient[b32] = struct{}{}
			recipients = append(recipients, b32)
		}
		_, _ = addAccount(b32)
	}

	for _, msg := range tx.GetMsgs() {
		switch m := msg.(type) {
		case *banktypes.MsgSend:
			addSender(m.FromAddress)
			addRecipient(m.ToAddress)
		case *banktypes.MsgMultiSend:
			for _, in := range m.Inputs {
				addSender(in.Address)
			}
			for _, out := range m.Outputs {
				addRecipient(out.Address)
			}
		case *tokenmoduletypes.MsgMint:
			addSender(m.Owner)
			addRecipient(m.ToAddress)
		case *tokenmoduletypes.MsgBurn:
			addSender(m.Owner)
		case *tokenmoduletypes.MsgCreateToken:
			addSender(m.Owner)
		case *tokenmoduletypes.MsgUpdateTokenURI:
			addSender(m.Owner)
		case *wasmtypes.MsgExecuteContract:
			addSender(m.Sender)
		case *wasmtypes.MsgInstantiateContract:
			addSender(m.Sender)
			if m.Admin != "" {
				_, _ = addAccount(m.Admin)
			}
		case *wasmtypes.MsgInstantiateContract2:
			addSender(m.Sender)
			if m.Admin != "" {
				_, _ = addAccount(m.Admin)
			}
		}
	}

	// Also inspect emitted standard transfer/message events to catch any additional
	// 20-byte participants (e.g. bank sends triggered inside other modules/contracts).
	if em := ctx.EventManager(); em != nil {
		for _, ev := range em.Events() {
			switch ev.Type {
			case banktypes.EventTypeTransfer:
				for _, attr := range ev.Attributes {
					switch attr.Key {
					case banktypes.AttributeKeySender:
						addSender(attr.Value)
					case banktypes.AttributeKeyRecipient:
						addRecipient(attr.Value)
					}
				}
			case sdk.EventTypeMessage:
				for _, attr := range ev.Attributes {
					if attr.Key == sdk.AttributeKeySender {
						addSender(attr.Value)
					}
				}
			}
		}
	}

	if len(accounts) == 0 {
		return
	}

	attrs := make([]sdk.Attribute, 0, 1+2*(len(senders)+len(recipients)+len(accounts)))
	attrs = append(attrs, sdk.NewAttribute("address_prefix", prefix))

	for _, s := range senders {
		if hexAddr, err := appparams.Bech32ToEIP55(s); err == nil {
			attrs = append(attrs,
				sdk.NewAttribute("sender", s),
				sdk.NewAttribute("sender_hex", hexAddr),
			)
		}
	}
	for _, r := range recipients {
		if hexAddr, err := appparams.Bech32ToEIP55(r); err == nil {
			attrs = append(attrs,
				sdk.NewAttribute("recipient", r),
				sdk.NewAttribute("recipient_hex", hexAddr),
			)
		}
	}
	for _, a := range accounts {
		if hexAddr, err := appparams.Bech32ToEIP55(a); err == nil {
			attrs = append(attrs,
				sdk.NewAttribute("account", a),
				sdk.NewAttribute("account_hex", hexAddr),
			)
		}
	}

	ctx.EventManager().EmitEvent(sdk.NewEvent(EventTypeAddressCorrelation, attrs...))
}
