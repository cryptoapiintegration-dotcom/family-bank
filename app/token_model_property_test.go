package app_test

import (
	"bytes"
	"fmt"
	"math/big"
	"math/rand"
	"testing"

	"cosmossdk.io/math"
	sdk "github.com/cosmos/cosmos-sdk/types"
	banktypes "github.com/cosmos/cosmos-sdk/x/bank/types"
	"github.com/stretchr/testify/require"

	tokentypes "github.com/firmachain/firmachain/x/token/types"
)

type modelToken struct {
	denom, symbol, name, uri string
	decimal                  uint64
	owner                    int
	supply                   *big.Int
	balances                 [3]*big.Int
	mints, burns             uint64
}

func modelExecEvents(e *env, msg sdk.Msg) (events sdk.Events, err error) {
	handler := e.s.App.MsgServiceRouter().Handler(msg)
	e.t.Helper()
	require.NotNil(e.t, handler)
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("panic: %v", recovered)
		}
	}()
	ctx, write := e.ctx.CacheContext()
	result, err := handler(ctx, msg)
	if err != nil {
		return nil, err
	}
	events = result.GetEvents()
	write()
	return events, nil
}

func requireModelEvent(t *testing.T, events sdk.Events, expected map[string]string) {
	t.Helper()
	for _, event := range events {
		if event.Type != sdk.EventTypeMessage {
			continue
		}
		attributes := make(map[string]string, len(event.Attributes))
		for _, attribute := range event.Attributes {
			attributes[attribute.Key] = attribute.Value
		}
		if attributes["TokenID"] != expected["TokenID"] {
			continue
		}
		for key, value := range expected {
			require.Equal(t, value, attributes[key], "event attribute %s for %s", key, expected["TokenID"])
		}
		return
	}
	require.Failf(t, "missing token event", "token=%s events=%v", expected["TokenID"], events)
}

func modelInt(x *big.Int) math.Int  { return math.NewIntFromBigInt(new(big.Int).Set(x)) }
func modelCopy(x *big.Int) *big.Int { return new(big.Int).Set(x) }

func modelStoreSnapshot(e *env) []byte {
	var out bytes.Buffer
	for _, key := range []string{banktypes.StoreKey, tokentypes.StoreKey} {
		it := e.ctx.KVStore(e.s.App.GetKey(key)).Iterator(nil, nil)
		for ; it.Valid(); it.Next() {
			fmt.Fprintf(&out, "%s:%x=%x\n", key, it.Key(), it.Value())
		}
		it.Close()
	}
	return out.Bytes()
}

func modelAmount(r *rand.Rand, upper *big.Int) *big.Int {
	max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 256), big.NewInt(1))
	candidates := []*big.Int{
		big.NewInt(0), big.NewInt(1), big.NewInt(2),
		new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 63), big.NewInt(1)),
		new(big.Int).Lsh(big.NewInt(1), 63),
		new(big.Int).Lsh(big.NewInt(1), 64),
		new(big.Int).Lsh(big.NewInt(1), 127),
		new(big.Int).Lsh(big.NewInt(1), 128),
		new(big.Int).Lsh(big.NewInt(1), 255), max,
	}
	if upper.Sign() > 0 {
		candidates = append(candidates, modelCopy(upper), new(big.Int).Rand(r, new(big.Int).Add(upper, big.NewInt(1))))
	}
	return modelCopy(candidates[r.Intn(len(candidates))])
}

func TestTokenModelRandomTransactions(t *testing.T) {
	for _, seed := range []int64{7, 2025, 0x5eed} {
		t.Run(fmt.Sprintf("seed=%d", seed), func(t *testing.T) {
			r := rand.New(rand.NewSource(seed))
			e := newEnv(t)
			decimals := []uint64{0, 1, 6, 8, 18, 36}
			tokens := make([]*modelToken, 0, len(decimals))
			max := new(big.Int).Sub(new(big.Int).Lsh(big.NewInt(1), 256), big.NewInt(1))
			check := func(step int) {
				t.Helper()
				bk := e.s.App.AppKeepers.BankKeeper
				tk := e.s.App.AppKeepers.TokenKeeper
				for _, m := range tokens {
					sum := big.NewInt(0)
					for i := range m.balances {
						got := bk.GetBalance(e.ctx, e.addr(i), m.denom).Amount.String()
						require.Equal(t, m.balances[i].String(), got, "seed=%d step=%d denom=%s account=%d", seed, step, m.denom, i)
						sum.Add(sum, m.balances[i])
					}
					require.Equal(t, m.supply.String(), sum.String(), "seed=%d step=%d sum %s", seed, step, m.denom)
					require.Equal(t, m.supply.String(), bk.GetSupply(e.ctx, m.denom).Amount.String(), "seed=%d step=%d bank supply %s", seed, step, m.denom)
					data, found := tk.GetTokenData(e.ctx, m.denom)
					require.True(t, found, "seed=%d step=%d token=%s", seed, step, m.denom)
					require.Equal(t, tokentypes.TokenData{Owner: e.addr(m.owner).String(), TokenID: m.denom, Name: m.name, Symbol: m.symbol, TokenURI: m.uri, Decimal: m.decimal, Mintable: true, Burnable: true, MintSequence: m.mints, BurnSequence: m.burns}, data, "seed=%d step=%d token=%s", seed, step, m.denom)
					md, found := bk.GetDenomMetaData(e.ctx, m.denom)
					require.True(t, found, "seed=%d step=%d metadata=%s", seed, step, m.denom)
					require.Equal(t, m.uri, md.URI, "seed=%d step=%d metadata URI=%s", seed, step, m.denom)
				}
			}
			for step := 0; step < 2006; step++ {
				if step < len(decimals) || (len(tokens) < 12 && r.Intn(300) == 0) {
					d := decimals[step%len(decimals)]
					symbol := fmt.Sprintf("MODEL%dSTEP%d", d, step)
					owner := r.Intn(3)
					supply := modelAmount(r, max)
					if supply.Sign() == 0 {
						supply.SetInt64(1)
					}
					m := &modelToken{denom: tokentypes.TokenIDFromSymbol(symbol), symbol: symbol, name: "Model " + symbol, uri: "uri/initial", decimal: d, owner: owner, supply: modelCopy(supply), mints: 1}
					for i := range m.balances {
						m.balances[i] = big.NewInt(0)
					}
					m.balances[owner].Set(supply)
					events, err := modelExecEvents(e, tokentypes.NewMsgCreateToken(e.addr(owner).String(), m.name, symbol, m.uri, modelInt(supply), d, true, true))
					require.NoError(t, err, "seed=%d step=%d create %s supply=%s", seed, step, symbol, supply)
					requireModelEvent(t, events, map[string]string{"Owner": e.addr(m.owner).String(), "TokenID": m.denom, "TokenName": m.name, "TokenSymbol": m.symbol})
					tokens = append(tokens, m)
					check(step)
					continue
				}
				m := tokens[r.Intn(len(tokens))]
				op := r.Intn(4)
				actor, target := r.Intn(3), r.Intn(3)
				var amount *big.Int
				var msg sdk.Msg
				valid := true
				before := modelStoreSnapshot(e)
				switch op {
				case 0: // mint
					room := new(big.Int).Sub(max, m.supply)
					amount = modelAmount(r, room)
					if r.Intn(6) == 0 && room.Cmp(max) < 0 {
						amount = new(big.Int).Add(room, big.NewInt(1))
					}
					if r.Intn(8) == 0 {
						actor = (m.owner + 1) % 3
					}
					valid = amount.Sign() > 0 && amount.Cmp(room) <= 0 && actor == m.owner
					msg = tokentypes.NewMsgMint(e.addr(actor).String(), m.denom, modelInt(amount), e.addr(target).String())
				case 1: // burn: only owner balance can be burned
					amount = modelAmount(r, m.balances[m.owner])
					if r.Intn(6) == 0 && m.balances[m.owner].Cmp(max) < 0 {
						amount = new(big.Int).Add(m.balances[m.owner], big.NewInt(1))
					}
					if r.Intn(8) == 0 {
						actor = (m.owner + 1) % 3
					}
					valid = amount.Sign() > 0 && amount.Cmp(m.balances[m.owner]) <= 0 && actor == m.owner
					msg = tokentypes.NewMsgBurn(e.addr(actor).String(), m.denom, modelInt(amount))
				case 2: // bank send
					if target == actor {
						target = (actor + 1) % 3
					}
					amount = modelAmount(r, m.balances[actor])
					if r.Intn(6) == 0 && m.balances[actor].Cmp(max) < 0 {
						amount = new(big.Int).Add(m.balances[actor], big.NewInt(1))
					}
					valid = amount.Sign() > 0 && amount.Cmp(m.balances[actor]) <= 0
					msg = banktypes.NewMsgSend(e.addr(actor), e.addr(target), sdk.NewCoins(sdk.NewCoin(m.denom, modelInt(amount))))
				case 3: // URI update
					if r.Intn(8) == 0 {
						actor = (m.owner + 1) % 3
					} else {
						actor = m.owner
					}
					valid = actor == m.owner
					msg = tokentypes.NewMsgUpdateTokenURI(e.addr(actor).String(), m.denom, fmt.Sprintf("uri/%d/%d", seed, step))
				}
				events, err := modelExecEvents(e, msg)
				if !valid {
					want := ""
					switch op {
					case 0, 1:
						switch {
						case amount.Sign() == 0:
							want = "amount must be a positive integer"
						case actor != m.owner:
							want = "incorrect owner"
						case op == 0:
							want = "TotalSupply cannot exceed 2^256-1"
						default:
							want = "account balance is not enough to burn"
						}
					case 2:
						if amount.Sign() == 0 {
							want = "invalid coins"
						} else {
							want = "insufficient funds"
						}
					case 3:
						want = "incorrect owner"
					}
					require.ErrorContains(t, err, want, "seed=%d step=%d op=%d token=%s actor=%d amount=%v", seed, step, op, m.denom, actor, amount)
					require.Equal(t, before, modelStoreSnapshot(e), "seed=%d step=%d rejected op=%d mutated store", seed, step, op)
				} else {
					require.NoError(t, err, "seed=%d step=%d op=%d token=%s actor=%d amount=%v", seed, step, op, m.denom, actor, amount)
					switch op {
					case 0:
						m.supply.Add(m.supply, amount)
						m.balances[target].Add(m.balances[target], amount)
						m.mints++
					case 1:
						m.supply.Sub(m.supply, amount)
						m.balances[m.owner].Sub(m.balances[m.owner], amount)
						m.burns++
					case 2:
						m.balances[actor].Sub(m.balances[actor], amount)
						m.balances[target].Add(m.balances[target], amount)
					case 3:
						m.uri = fmt.Sprintf("uri/%d/%d", seed, step)
					}
					expected := map[string]string{"Owner": e.addr(actor).String(), "TokenID": m.denom}
					switch op {
					case 0:
						expected["MintAmount"] = amount.String()
						expected["TotalSupply"] = m.supply.String()
					case 1:
						expected["BurnAmount"] = amount.String()
						expected["TotalSupply"] = m.supply.String()
					case 3:
						expected["TokenURI"] = m.uri
					}
					if op != 2 {
						requireModelEvent(t, events, expected)
					}
				}
				check(step)
			}
			require.Greater(t, len(tokens), len(decimals), "seed=%d had no random creates", seed)
		})
	}
}
