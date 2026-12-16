package types_test

import (
	"math/big"
	"testing"

	"github.com/firmachain/firmachain/x/token/types"
	"github.com/stretchr/testify/require"
)

func TestParseAmount(t *testing.T) {
	limit := new(big.Int).Lsh(big.NewInt(1), 256)
	max := new(big.Int).Sub(new(big.Int).Set(limit), big.NewInt(1)).String()
	for _, tc := range []struct{ input, want string }{
		{"010", ""}, {"00", ""}, {"0", "0"}, {"10", "10"}, {max, max}, {"0x10", ""},
		{"-1", ""}, {"+1", ""}, {"", ""}, {limit.String(), ""},
		{" 1", ""}, {"1 ", ""}, {"1\n", ""}, {"１", ""},
	} {
		t.Run(tc.input, func(t *testing.T) {
			value, err := types.ParseAmount(tc.input)
			if tc.want == "" {
				want := "decimal digits only"
				if tc.input == "010" || tc.input == "00" {
					want = "leading zeroes"
				} else if tc.input == limit.String() {
					want = "between 0 and 2^256-1"
				}
				require.ErrorContains(t, err, want)
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, value.String())
		})
	}
}
