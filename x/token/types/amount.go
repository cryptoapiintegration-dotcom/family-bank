package types

import (
	"fmt"
	"math/big"

	"cosmossdk.io/math"
)

// ParseAmount accepts only the canonical decimal form of an unsigned 256-bit
// value: digits only, no leading zeroes ("0" itself is allowed). Rejecting
// "010" avoids any octal/decimal ambiguity in payment amounts.
func ParseAmount(s string) (math.Int, error) {
	if s == "" {
		return math.Int{}, fmt.Errorf("amount must contain decimal digits only")
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return math.Int{}, fmt.Errorf("amount must contain decimal digits only (no signs, prefixes or whitespace)")
		}
	}
	if len(s) > 1 && s[0] == '0' {
		return math.Int{}, fmt.Errorf("amount must not have leading zeroes")
	}
	n, ok := new(big.Int).SetString(s, 10)
	if !ok || n.BitLen() > 256 {
		return math.Int{}, fmt.Errorf("amount must be between 0 and 2^256-1")
	}
	return math.NewIntFromBigInt(n), nil
}
