package app_test

import (
	"testing"
	"time"

	"cosmossdk.io/math"
	tmproto "github.com/cometbft/cometbft/proto/tendermint/types"
	"github.com/cosmos/cosmos-sdk/crypto/keys/ed25519"
	sdk "github.com/cosmos/cosmos-sdk/types"
	stakingtypes "github.com/cosmos/cosmos-sdk/x/staking/types"
	"github.com/stretchr/testify/require"
)

// A zero commission must survive block processing, including when the
// validator's maximum rate and maximum daily change are also zero.
func TestValidatorZeroCommission(t *testing.T) {
	e := newEnv(t)
	e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})
	op := e.addr(0)
	e.fund(op, bondDenom, pow10(18))
	valAddr := sdk.ValAddress(op).String()
	zero := math.LegacyZeroDec()
	msg, err := stakingtypes.NewMsgCreateValidator(valAddr,
		ed25519.GenPrivKeyFromSecret([]byte("zero-commission")).PubKey(), coin(bondDenom, pow10(18)),
		stakingtypes.NewDescription("zero-commission", "", "", "", ""),
		stakingtypes.NewCommissionRates(zero, zero, zero), math.NewInt(1))
	require.NoError(t, err)
	e.mustExec(msg)
	initial := e.validator(valAddr).Commission
	for i := 0; i < 100; i++ {
		e.ctx = e.ctx.WithBlockHeight(e.ctx.BlockHeight() + 1).WithBlockTime(e.ctx.BlockTime().Add(time.Second))
		_, err := e.s.App.BeginBlocker(e.ctx)
		require.NoError(t, err)
		_, err = e.s.App.EndBlocker(e.ctx)
		require.NoError(t, err)
		require.Equal(t, initial, e.validator(valAddr).Commission, "block %d changed commission", i+1)
	}
	// The SDK permits a rate update only after 24 hours.
	e.ctx = e.ctx.WithBlockTime(e.ctx.BlockTime().Add(25 * time.Hour))
	e.mustExec(stakingtypes.NewMsgEditValidator(valAddr, stakingtypes.NewDescription("edited", "", "", "", ""), &zero, nil))
	require.True(t, e.validator(valAddr).Commission.Rate.IsZero())
}

func TestValidatorEditCommissionToZero(t *testing.T) {
	e := newEnv(t)
	e.ctx = e.ctx.WithConsensusParams(tmproto.ConsensusParams{Validator: &tmproto.ValidatorParams{PubKeyTypes: []string{"ed25519"}}})
	valAddr := e.newValidator(e.addr(0), "edit-zero-commission")
	// Respect the validator's 1% daily change limit while reducing 10% to 0%.
	for rate := int64(9); rate >= 0; rate-- {
		e.ctx = e.ctx.WithBlockTime(e.ctx.BlockTime().Add(25 * time.Hour))
		next := math.LegacyNewDecWithPrec(rate, 2)
		e.mustExec(stakingtypes.NewMsgEditValidator(valAddr, stakingtypes.NewDescription("edited", "", "", "", ""), &next, nil))
	}
	_, err := e.s.App.BeginBlocker(e.ctx)
	require.NoError(t, err)
	require.True(t, e.validator(valAddr).Commission.Rate.IsZero())
}
