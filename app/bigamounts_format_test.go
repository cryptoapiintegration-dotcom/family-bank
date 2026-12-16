package app_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"cosmossdk.io/math"

	"github.com/cosmos/cosmos-sdk/baseapp"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

// splitDecimals inserts the decimal point into a base-unit amount the way a
// wallet shows a token with `decimal` digits after the point.
func splitDecimals(amount string, decimal int) string {
	if decimal == 0 {
		return amount
	}
	if len(amount) <= decimal {
		amount = strings.Repeat("0", decimal-len(amount)+1) + amount
	}
	return amount[:len(amount)-decimal] + "." + amount[len(amount)-decimal:]
}

// Scenario 8: the same exact digits survive Coin.String, CLI parsing,
// proto JSON, amino JSON, tx encoding and gRPC responses.
func TestBigAmounts_Formatting(t *testing.T) {
	e := newEnv(t)
	owner := e.addr(0)
	app := e.s.App
	cdc := app.AppCodec()

	// 999999999999999999.999999999999999999 tokens with decimal=18
	const fracToken = "999999999999999999.999999999999999999"
	const base = "999999999999999999999999999999999999"

	t.Run("decimal 18 fraction table", func(t *testing.T) {
		require.Equal(t, fracToken, splitDecimals(base, 18))

		// LegacyDec has 18 fractional digits: exactly the 18 decimals of the token
		d, err := math.LegacyNewDecFromStr(fracToken)
		require.NoError(t, err)
		require.Equal(t, fracToken, d.String())
		require.Equal(t, base, d.MulInt(mustInt(t, pow10(18))).TruncateInt().String())
		require.Equal(t, base, d.MulInt(mustInt(t, pow10(18))).RoundInt().String())
		require.Equal(t, base, d.MulInt(mustInt(t, pow10(18))).Ceil().TruncateInt().String())
		back := math.LegacyNewDecFromIntWithPrec(mustInt(t, base), 18)
		require.Equal(t, fracToken, back.String())

		table := []struct{ amount, shown string }{
			{"1", "0.000000000000000001"},
			{"10", "0.000000000000000010"},
			{"1000000000000000000", "1.000000000000000000"},
			{"1000000000000000000053454", "1000000.000000000000053454"},
			{base, fracToken},
			{"999999999999999999999999999999999998", "999999999999999999.999999999999999998"},
		}
		for _, c := range table {
			require.Equal(t, c.shown, splitDecimals(c.amount, 18))
			dec, err := math.LegacyNewDecFromStr(c.shown)
			require.NoError(t, err)
			require.Equal(t, c.shown, dec.String())
			require.Equal(t, c.amount, dec.MulInt(mustInt(t, pow10(18))).TruncateInt().String())
		}

		// the wallet-visible string for decimal 36 and for 77 digits
		require.Equal(t, "0."+strings.Repeat("0", 35)+"1", splitDecimals("1", 36))
		require.Equal(t, "115792089237316195423570985008687907853269984665640564039457.584007913129639935", splitDecimals(maxUint256(), 18))
	})

	amounts := []struct {
		name    string
		decimal uint64
		amount  string
	}{
		{"max18", 18, base},
		{"spec", 18, "1000000000000000000053454"},
		{"wei", 18, "1"},
		{"max256", 18, maxUint256()},
		{"p255", 18, pow2(255)},
		{"p76", 18, pow10(76)},
		{"dec36", 36, bigSub(pow10(60), "1")},
		{"dec0", 0, repeatDigits(77)[:76]},
	}
	for i, c := range amounts {
		c := c
		symbol := "FMT" + string(rune('A'+i))
		t.Run(c.name, func(t *testing.T) {
			denom := e.createToken(owner, symbol, c.amount, c.decimal)

			// sdk.Coin / Coins String
			cn := coin(denom, c.amount)
			require.Equal(t, c.amount+denom, cn.String())
			require.Equal(t, c.amount+denom, sdk.NewCoins(cn).String())
			require.Equal(t, c.amount+".000000000000000000"+denom, sdk.NewDecCoinFromCoin(cn).String())

			// CLI parsing
			parsed, err := sdk.ParseCoinNormalized(c.amount + denom)
			require.NoError(t, err)
			require.Equal(t, cn, parsed)
			require.True(t, parsed.Amount.Equal(mustInt(t, c.amount)))
			pc, err := sdk.ParseCoinsNormalized("1" + denom + "," + c.amount + "ufct")
			require.NoError(t, err)
			require.Equal(t, c.amount, pc.AmountOf("ufct").String())
			n, ok := math.NewIntFromString(c.amount)
			require.True(t, ok)
			require.Equal(t, c.amount, n.String())

			// proto JSON of messages
			send := banktypes.NewMsgSend(owner, e.addr(1), sdk.NewCoins(cn))
			js, err := cdc.MarshalJSON(send)
			require.NoError(t, err)
			require.Contains(t, string(js), `"amount":"`+c.amount+`"`)
			var send2 banktypes.MsgSend
			require.NoError(t, cdc.UnmarshalJSON(js, &send2))
			require.Equal(t, c.amount, send2.Amount[0].Amount.String())

			mint := tokentypes.NewMsgMint(owner.String(), denom, mustInt(t, c.amount), e.addr(1).String())
			js, err = cdc.MarshalJSON(mint)
			require.NoError(t, err)
			require.Contains(t, string(js), `"amount":"`+c.amount+`"`)
			var mint2 tokentypes.MsgMint
			require.NoError(t, cdc.UnmarshalJSON(js, &mint2))
			require.Equal(t, c.amount, mint2.Amount.String())

			create := tokentypes.NewMsgCreateToken(owner.String(), "N", "SYM", "uri", mustInt(t, c.amount), c.decimal, true, true)
			js, err = cdc.MarshalJSON(create)
			require.NoError(t, err)
			require.Contains(t, string(js), `"totalSupply":"`+c.amount+`"`)

			// amino JSON (legacy) of the messages
			aj, err := app.LegacyAmino().MarshalJSON(mint)
			require.NoError(t, err)
			require.Contains(t, string(aj), `"amount":"`+c.amount+`"`)
			var mintAmino tokentypes.MsgMint
			require.NoError(t, app.LegacyAmino().UnmarshalJSON(aj, &mintAmino))
			require.Equal(t, c.amount, mintAmino.Amount.String())
			aj, err = app.LegacyAmino().MarshalJSON(send)
			require.NoError(t, err)
			require.Contains(t, string(aj), `"amount":"`+c.amount+`"`)

			// binary + JSON tx encoding
			txCfg := app.GetTxConfig()
			b := txCfg.NewTxBuilder()
			require.NoError(t, b.SetMsgs(send, mint))
			b.SetFeeAmount(sdk.NewCoins(coin("ufct", c.amount)))
			raw, err := txCfg.TxEncoder()(b.GetTx())
			require.NoError(t, err)
			decoded, err := txCfg.TxDecoder()(raw)
			require.NoError(t, err)
			msgs := decoded.GetMsgs()
			require.Equal(t, c.amount, msgs[0].(*banktypes.MsgSend).Amount[0].Amount.String())
			require.Equal(t, c.amount, msgs[1].(*tokentypes.MsgMint).Amount.String())
			require.Equal(t, c.amount, decoded.(sdk.FeeTx).GetFee()[0].Amount.String())
			txJSON, err := txCfg.TxJSONEncoder()(b.GetTx())
			require.NoError(t, err)
			// send amount, mint amount, fee amount
			require.Equal(t, 3, strings.Count(string(txJSON), `"amount":"`+c.amount+`"`))
			decodedJSON, err := txCfg.TxJSONDecoder()(txJSON)
			require.NoError(t, err)
			require.Equal(t, c.amount, decodedJSON.GetMsgs()[1].(*tokentypes.MsgMint).Amount.String())

			// gRPC: bank balances, supply, token data
			bq := e.bankQuery()
			br, err := bq.AllBalances(e.ctx, &banktypes.QueryAllBalancesRequest{Address: owner.String()})
			require.NoError(t, err)
			require.Equal(t, c.amount, br.Balances.AmountOf(denom).String())
			js, err = cdc.MarshalJSON(br)
			require.NoError(t, err)
			require.Contains(t, string(js), `"amount":"`+c.amount+`"`)

			sr, err := bq.TotalSupply(e.ctx, &banktypes.QueryTotalSupplyRequest{})
			require.NoError(t, err)
			require.Equal(t, c.amount, sr.Supply.AmountOf(denom).String())

			tq := tokentypes.NewQueryClient(&baseapp.QueryServiceTestHelper{GRPCQueryRouter: app.GRPCQueryRouter(), Ctx: e.ctx})
			tr, err := tq.TokenData(e.ctx, &tokentypes.QueryGetTokenDataRequest{TokenID: denom})
			require.NoError(t, err)
			require.Equal(t, c.amount, tr.TotalSupply.String())
			js, err = cdc.MarshalJSON(tr)
			require.NoError(t, err)
			require.Contains(t, string(js), `"totalSupply":"`+c.amount+`"`)

			ta, err := tq.TokenDataAll(e.ctx, &tokentypes.QueryAllTokenDataRequest{})
			require.NoError(t, err)
			found := false
			for _, s := range ta.TotalSupplies {
				if s.TokenID == denom {
					found = true
					require.Equal(t, c.amount, s.TotalSupply.String())
				}
			}
			require.True(t, found)
		})
	}
}
