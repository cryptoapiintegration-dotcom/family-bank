package familyapi

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/cosmos/cosmos-sdk/crypto/keys/secp256k1"
	sdk "github.com/cosmos/cosmos-sdk/types"
	"golang.org/x/crypto/bcrypt"

	appparams "github.com/firmachain/firmachain/app/params"
)

var (
	sdkConfigMu sync.Mutex
)

// InitBech32ConfigWithPrefix validates prefix, configures all 6 Cosmos SDK Bech32 prefixes,
// and seals sdk.GetConfig().
func InitBech32ConfigWithPrefix(prefix string) error {
	sdkConfigMu.Lock()
	defer sdkConfigMu.Unlock()
	return appparams.SetSdkConfigAndSealForPrefix(prefix)
}

// InitBech32Config resolves ADDRESS_PREFIX (defaulting to "fbank" when unset),
// sets all 6 Cosmos SDK Bech32 prefixes and seals sdk.GetConfig().
func InitBech32Config() {
	sdkConfigMu.Lock()
	defer sdkConfigMu.Unlock()
	if _, err := appparams.SetSdkConfigAndSealFromEnv(appparams.DefaultFamilyBankAddressPrefix); err != nil {
		panic(err)
	}
}

// ActiveAddressPrefix returns the active Bech32 account address prefix (initializing with default "fbank" if needed).
func ActiveAddressPrefix() string {
	InitBech32Config()
	return sdk.GetConfig().GetBech32AccountAddrPrefix()
}

func LoadOrGenerateMasterKey(rawEnv string, dataDir string) ([]byte, error) {
	if rawEnv != "" {
		key, err := decodeKey32(rawEnv)
		if err != nil {
			return nil, fmt.Errorf("invalid WALLET_MASTER_KEY: %w", err)
		}
		return key, nil
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	keyFile := filepath.Join(dataDir, ".wallet_master.key")
	if b, err := os.ReadFile(keyFile); err == nil {
		key, decErr := decodeKey32(strings.TrimSpace(string(b)))
		if decErr != nil {
			return nil, fmt.Errorf("invalid persisted master key %s: %w", keyFile, decErr)
		}
		return key, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read master key %s: %w", keyFile, err)
	}

	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, fmt.Errorf("generate master key: %w", err)
	}
	tmpFile := keyFile + ".tmp"
	if err := os.WriteFile(tmpFile, []byte(hex.EncodeToString(key)+"\n"), 0o600); err != nil {
		return nil, fmt.Errorf("write master key: %w", err)
	}
	if err := os.Rename(tmpFile, keyFile); err != nil {
		_ = os.Remove(tmpFile)
		return nil, fmt.Errorf("persist master key: %w", err)
	}
	return key, nil
}

func decodeKey32(s string) ([]byte, error) {
	if b, err := hex.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if b, err := base64.RawURLEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	return nil, errors.New("expected 32-byte hex or base64 key")
}

func GenerateWallet() (*secp256k1.PrivKey, string, error) {
	InitBech32Config()
	priv := secp256k1.GenPrivKey()
	addr := sdk.AccAddress(priv.PubKey().Address()).String()
	return priv, addr, nil
}

func PrivKeyFromHex(privHex string) (*secp256k1.PrivKey, string, error) {
	InitBech32Config()
	raw, err := hex.DecodeString(strings.TrimPrefix(strings.TrimSpace(privHex), "0x"))
	if err != nil {
		return nil, "", fmt.Errorf("decode priv key hex: %w", err)
	}
	if len(raw) != 32 {
		return nil, "", fmt.Errorf("expected 32-byte secp256k1 private key, got %d bytes", len(raw))
	}
	priv := &secp256k1.PrivKey{Key: raw}
	addr := sdk.AccAddress(priv.PubKey().Address()).String()
	return priv, addr, nil
}

func EncryptKey(masterKey []byte, plaintext []byte) (ciphertext []byte, nonce []byte, err error) {
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return nil, nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, err
	}
	nonce = make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, nil, err
	}
	ciphertext = gcm.Seal(nil, nonce, plaintext, nil)
	return ciphertext, nonce, nil
}

func DecryptKey(masterKey []byte, ciphertext []byte, nonce []byte) ([]byte, error) {
	block, err := aes.NewCipher(masterKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, nonce, ciphertext, nil)
}

func HashSecret(secret string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(secret), 10)
	if err != nil {
		return "", err
	}
	return string(b), nil
}

func VerifySecret(hash, secret string) bool {
	if hash == "" || secret == "" {
		return false
	}
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(secret)) == nil
}

func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func RandomToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func GenerateInviteCode() (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 8)
	if _, err := io.ReadFull(rand.Reader, b); err != nil {
		return "", err
	}
	var sb strings.Builder
	sb.WriteString("FB-")
	for i := 0; i < 8; i++ {
		if i == 4 {
			sb.WriteByte('-')
		}
		sb.WriteByte(alphabet[int(b[i])%len(alphabet)])
	}
	return sb.String(), nil
}
