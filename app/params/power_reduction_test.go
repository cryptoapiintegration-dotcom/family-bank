package params_test

import (
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/firmachain/firmachain/app/params"
)

func TestBondUnitPowerReduction(t *testing.T) {
	require.Equal(t, 18, params.HumanCoinExponent)
	require.Equal(t, math.NewInt(1_000_000_000_000_000_000), sdk.DefaultPowerReduction)
}
