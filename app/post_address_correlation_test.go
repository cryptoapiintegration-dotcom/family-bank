package app

import (
	"encoding/hex"
	"testing"

	"cosmossdk.io/log"
	"cosmossdk.io/math"
	storetypes "cosmossdk.io/store/types"
	cmtproto "github.com/cometbft/cometbft/proto/tendermint/types"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/cosmos/cosmos-sdk/types/bech32"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	appparams "github.com/firmachain/firmachain/app/params"
	tokenmoduletypes "github.com/firmachain/firmachain/x/token/types"
)

type stubTx struct {
	sdk.Tx
	msgs []sdk.Msg
}

func (s stubTx) GetMsgs() []sdk.Msg { return s.msgs }

func makeTestContext(checkTx, reCheckTx bool) sdk.Context {
	ctx := sdk.NewContext(nil, cmtproto.Header{}, checkTx, log.NewNopLogger())
	ctx = ctx.WithIsReCheckTx(reCheckTx)
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	ctx = ctx.WithGasMeter(storetypes.NewGasMeter(100_000))
	return ctx
}

func TestAddressCorrelationPostDecorator_BankSendAndTokenMintBurn(t *testing.T) {
	prefix := sdk.GetConfig().GetBech32AccountAddrPrefix()
	if prefix == "" {
		prefix = appparams.Bech32PrefixAccAddr
	}

	raw1, _ := hex.DecodeString("5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")
	raw2, _ := hex.DecodeString("fb6916095ca1df60bb79ce92ce3ea74c37c5d359")
	addr1, err := bech32.ConvertAndEncode(prefix, raw1)
	if err != nil {
		t.Fatalf("encode addr1: %v", err)
	}
	addr2, err := bech32.ConvertAndEncode(prefix, raw2)
	if err != nil {
		t.Fatalf("encode addr2: %v", err)
	}
	hex1 := "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"
	hex2 := "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359"

	dec := NewAddressCorrelationPostDecorator()
	noopNext := func(ctx sdk.Context, tx sdk.Tx, simulate, success bool) (sdk.Context, error) {
		return ctx, nil
	}

	t.Run("bank MsgSend emits address_correlation without consuming gas", func(t *testing.T) {
		ctx := makeTestContext(false, false)
		gasBefore := ctx.GasMeter().GasConsumed()
		tx := stubTx{
			msgs: []sdk.Msg{
				&banktypes.MsgSend{
					FromAddress: addr1,
					ToAddress:   addr2,
					Amount:      sdk.NewCoins(sdk.NewCoin("urub", math.NewInt(100))),
				},
			},
		}
		ctx, err := dec.PostHandle(ctx, tx, false, true, noopNext)
		if err != nil {
			t.Fatalf("PostHandle: %v", err)
		}
		if ctx.GasMeter().GasConsumed() != gasBefore {
			t.Fatalf("expected 0 gas consumed, got %d", ctx.GasMeter().GasConsumed()-gasBefore)
		}
		events := ctx.EventManager().Events()
		if len(events) != 1 || events[0].Type != EventTypeAddressCorrelation {
			t.Fatalf("expected 1 %s event, got %+v", EventTypeAddressCorrelation, events)
		}
		attrs := make(map[string][]string)
		for _, a := range events[0].Attributes {
			attrs[a.Key] = append(attrs[a.Key], a.Value)
		}
		if len(attrs["address_prefix"]) != 1 || attrs["address_prefix"][0] != prefix {
			t.Fatalf("unexpected address_prefix: %+v", attrs["address_prefix"])
		}
		if len(attrs["sender"]) != 1 || attrs["sender"][0] != addr1 || attrs["sender_hex"][0] != hex1 {
			t.Fatalf("unexpected sender attrs: %+v %+v", attrs["sender"], attrs["sender_hex"])
		}
		if len(attrs["recipient"]) != 1 || attrs["recipient"][0] != addr2 || attrs["recipient_hex"][0] != hex2 {
			t.Fatalf("unexpected recipient attrs: %+v %+v", attrs["recipient"], attrs["recipient_hex"])
		}
		if len(attrs["account"]) != 2 || len(attrs["account_hex"]) != 2 {
			t.Fatalf("expected 2 account pairs, got %+v", attrs["account"])
		}
	})

	t.Run("x/token MsgMint and MsgBurn emit address_correlation", func(t *testing.T) {
		ctx := makeTestContext(false, false)
		tx := stubTx{
			msgs: []sdk.Msg{
				&tokenmoduletypes.MsgMint{
					Owner:     addr1,
					TokenID:   "urub",
					Amount:    math.NewInt(500),
					ToAddress: addr2,
				},
				&tokenmoduletypes.MsgBurn{
					Owner:   addr2,
					TokenID: "urub",
					Amount:  math.NewInt(100),
				},
			},
		}
		ctx, err := dec.PostHandle(ctx, tx, false, true, noopNext)
		if err != nil {
			t.Fatalf("PostHandle: %v", err)
		}
		events := ctx.EventManager().Events()
		if len(events) != 1 || events[0].Type != EventTypeAddressCorrelation {
			t.Fatalf("expected 1 %s event, got %+v", EventTypeAddressCorrelation, events)
		}
	})

	t.Run("nil next PostHandler does not panic", func(t *testing.T) {
		ctx := makeTestContext(false, false)
		tx := stubTx{
			msgs: []sdk.Msg{
				&banktypes.MsgSend{
					FromAddress: addr1,
					ToAddress:   addr2,
					Amount:      sdk.NewCoins(sdk.NewCoin("urub", math.NewInt(10))),
				},
			},
		}
		ctx, err := dec.PostHandle(ctx, tx, false, true, nil)
		if err != nil {
			t.Fatalf("PostHandle(nil next): %v", err)
		}
		events := ctx.EventManager().Events()
		if len(events) != 1 || events[0].Type != EventTypeAddressCorrelation {
			t.Fatalf("expected 1 %s event with nil next, got %+v", EventTypeAddressCorrelation, events)
		}
	})

	t.Run("skipped on simulate, checkTx, reCheckTx, or failed tx", func(t *testing.T) {
		tx := stubTx{msgs: []sdk.Msg{&banktypes.MsgSend{FromAddress: addr1, ToAddress: addr2}}}
		for _, tc := range []struct {
			name      string
			checkTx   bool
			reCheckTx bool
			simulate  bool
			success   bool
		}{
			{"simulate", false, false, true, true},
			{"checkTx", true, false, false, true},
			{"reCheckTx", false, true, false, true},
			{"failed", false, false, false, false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				ctx := makeTestContext(tc.checkTx, tc.reCheckTx)
				ctx, err := dec.PostHandle(ctx, tx, tc.simulate, tc.success, noopNext)
				if err != nil {
					t.Fatalf("PostHandle: %v", err)
				}
				if len(ctx.EventManager().Events()) != 0 {
					t.Fatalf("expected 0 events for %s, got %+v", tc.name, ctx.EventManager().Events())
				}
			})
		}
	})
}
