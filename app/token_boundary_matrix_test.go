package app_test

import (
	"fmt"
	"math/big"
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

func TestTokenAmountBoundaryMatrix(t *testing.T) {
	powers := []uint{63, 64, 127, 128, 255, 256}
	values := []string{"1"}
	for _, bit := range powers {
		n := new(big.Int).Lsh(big.NewInt(1), bit)
		values = append(values, new(big.Int).Sub(n, big.NewInt(1)).String(), n.String())
	}
	max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 256), big.NewInt(1))
	values = append(values, new(big.Int).Sub(max, big.NewInt(1)).String())
	for i, input := range values {
		t.Run(fmt.Sprintf("case=%d/amount=%s", i, input), func(t *testing.T) {
			parsed, err := tokentypes.ParseAmount(input)
			if new(big.Int).Lsh(big.NewInt(1), 256).String() == input {
				require.ErrorContains(t, err, "between 0 and 2^256-1", "amount=%s", input)
				return
			}
			require.NoError(t, err, "amount=%s", input)
			e := newEnv(t)
			owner, receiver := e.addr(0), e.addr(1)
			symbol := "BOUNDARY"
			denom := tokentypes.TokenIDFromSymbol(symbol)
			require.NoError(t, e.exec(tokentypes.NewMsgCreateToken(owner.String(), "Boundary", symbol, "", parsed, 18, true, true)), "create amount=%s", input)
			require.Equal(t, input, e.supply(denom), "create amount=%s", input)
			require.NoError(t, e.burn(owner, denom, input), "burn amount=%s", input)
			require.Equal(t, "0", e.supply(denom), "burn amount=%s", input)
			require.NoError(t, e.mint(owner, denom, input, owner), "mint amount=%s", input)
			require.Equal(t, input, e.supply(denom), "mint amount=%s", input)
			require.NoError(t, e.send(owner, receiver, coin(denom, input)), "send amount=%s", input)
			require.Equal(t, "0", e.bal(owner, denom), "send owner amount=%s", input)
			require.Equal(t, input, e.bal(receiver, denom), "send receiver amount=%s", input)
		})
	}
	for _, input := range []string{"0", "-1"} {
		t.Run("rejected/"+input, func(t *testing.T) {
			e := newEnv(t)
			owner := e.addr(0)
			_, err := tokentypes.ParseAmount(input)
			if input == "0" {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "decimal digits only")
			}
			amount, ok := math.NewIntFromString(input)
			require.True(t, ok)
			require.ErrorContains(t, e.exec(tokentypes.NewMsgCreateToken(owner.String(), "Boundary", "BOUNDARY", "", amount, 6, true, true)), "totalSupply must be a positive integer", "create amount=%s", input)
			denom := e.createToken(owner, "BOUNDARY", "1", 6)
			require.ErrorContains(t, e.exec(tokentypes.NewMsgMint(owner.String(), denom, amount, owner.String())), "amount must be a positive integer", "mint amount=%s", input)
			require.ErrorContains(t, e.exec(tokentypes.NewMsgBurn(owner.String(), denom, amount)), "amount must be a positive integer", "burn amount=%s", input)
			send := &banktypes.MsgSend{FromAddress: owner.String(), ToAddress: e.addr(1).String(), Amount: sdk.Coins{{Denom: denom, Amount: amount}}}
			require.ErrorContains(t, e.exec(send), "invalid coins", "send amount=%s", input)
			require.Equal(t, "1", e.supply(denom), "rejected amount=%s", input)
		})
	}
}
