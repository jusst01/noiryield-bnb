#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BIN_DIR="${PKG_DIR}/.bin"
PTAU_DIR="${PKG_DIR}/ptau"
CIRCUITS_DIR="${PKG_DIR}/circuits"
BUILD_DIR="${PKG_DIR}/build"

CIRCOM_VERSION="2.2.2"
CIRCOM_URL="https://github.com/iden3/circom/releases/download/v${CIRCOM_VERSION}/circom-linux-amd64"
CIRCOM_SHA256="f3d8d1fdbc123779b80e210c909ee941d7a1e130c70365524646b48b8b0fe9d5"
CIRCOM_BIN="${BIN_DIR}/circom"

PTAU_URL="https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_14.ptau"
PTAU_SHA256="3ca1149e9349b22b0ee0649399cfb787677129b7b1189d1899fc0d615d9583db"
PTAU_FILE="${PTAU_DIR}/ppot_0080_14.ptau"
MIN_PTAU_BYTES=18000000

SNARKJS_BIN="${PKG_DIR}/node_modules/.bin/snarkjs"

# Public beacon exponent (2^10 iterations)
BEACON_EXP=10

verify_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(sha256sum "${file}" | awk '{print $1}')"
  if [[ "${actual}" != "${expected}" ]]; then
    echo "[build-circuits] ERROR: SHA-256 mismatch for ${file}" >&2
    echo "[build-circuits]   expected: ${expected}" >&2
    echo "[build-circuits]   actual:   ${actual}" >&2
    return 1
  fi
}

download_verified() {
  local url="$1"
  local dest="$2"
  local expected_sha256="$3"
  local mode="$4"
  local label="$5"

  if [[ -f "${dest}" ]]; then
    if ! verify_sha256 "${dest}" "${expected_sha256}"; then
      echo "[build-circuits] ERROR: Existing ${label} failed SHA-256 check; remove ${dest} and retry." >&2
      return 1
    fi
    chmod "${mode}" "${dest}"
    return 0
  fi

  local tmp="${dest}.tmp.$$"
  rm -f "${tmp}"
  echo "[build-circuits] Downloading ${label}..."
  if ! curl -fsSL -o "${tmp}" "${url}"; then
    rm -f "${tmp}"
    echo "[build-circuits] ERROR: Failed to download ${label} from ${url}" >&2
    return 1
  fi
  if ! verify_sha256 "${tmp}" "${expected_sha256}"; then
    rm -f "${tmp}"
    echo "[build-circuits] ERROR: Downloaded ${label} failed SHA-256 check; removed temp file." >&2
    return 1
  fi
  chmod "${mode}" "${tmp}"
  mv -f "${tmp}" "${dest}"
}

mkdir -p "${BIN_DIR}" "${PTAU_DIR}" "${BUILD_DIR}"

download_verified "${CIRCOM_URL}" "${CIRCOM_BIN}" "${CIRCOM_SHA256}" "0755" "circom v${CIRCOM_VERSION}"

ACTUAL_VERSION="$("${CIRCOM_BIN}" --version)"
echo "[build-circuits] Using: ${ACTUAL_VERSION} (sha256 verified)"
if [[ "${ACTUAL_VERSION}" != *"${CIRCOM_VERSION}"* ]]; then
  echo "[build-circuits] ERROR: Expected circom ${CIRCOM_VERSION}, got: ${ACTUAL_VERSION}" >&2
  exit 1
fi

download_verified "${PTAU_URL}" "${PTAU_FILE}" "${PTAU_SHA256}" "0644" "PSE Perpetual Powers of Tau (pot14)"

PTAU_BYTES="$(wc -c < "${PTAU_FILE}")"
echo "[build-circuits] Using ptau: ${PTAU_FILE} (${PTAU_BYTES} bytes, sha256 verified)"
if [[ "${PTAU_BYTES}" -lt "${MIN_PTAU_BYTES}" ]]; then
  echo "[build-circuits] ERROR: ptau file too small (${PTAU_BYTES} bytes < ${MIN_PTAU_BYTES})" >&2
  exit 1
fi

if [[ ! -x "${SNARKJS_BIN}" ]]; then
  echo "[build-circuits] ERROR: snarkjs binary not found at ${SNARKJS_BIN}" >&2
  exit 1
fi

# Compute reproducible SHA-256 beacon hex directly from seed label
BEACON_HASH="$(node -e "import('node:crypto').then(c => console.log(c.createHash('sha256').update('NoirYield-BNB-2026-12-18-Phase2-Final-Beacon').digest('hex')))")"
echo "[build-circuits] Phase 2 beacon: ${BEACON_HASH} (2^${BEACON_EXP} iterations)"

compile_circuit() {
  local name="$1"
  local verifier_name="${name}Verifier"
  local src="${CIRCUITS_DIR}/${name}.circom"
  local r1cs="${BUILD_DIR}/${name}.r1cs"
  local zkey0="${BUILD_DIR}/${name}_0000.zkey"
  local zkey1="${BUILD_DIR}/${name}_0001.zkey"
  local zkey_final="${BUILD_DIR}/${name}_final.zkey"
  local vkey="${BUILD_DIR}/${name}_vkey.json"
  local sol="${BUILD_DIR}/${verifier_name}.sol"

  echo ""
  echo "=== Building ${name} ==="
  "${CIRCOM_BIN}" "${src}" \
    --r1cs --wasm --sym --O2 \
    -l "${PKG_DIR}/node_modules" \
    -o "${BUILD_DIR}"

  echo "[${name}] R1CS info:"
  "${SNARKJS_BIN}" r1cs info "${r1cs}"

  echo "[${name}] Groth16 setup (Phase 2 initial zkey)..."
  "${SNARKJS_BIN}" groth16 setup "${r1cs}" "${PTAU_FILE}" "${zkey0}"

  local entropy
  entropy="$(node -e "import('node:crypto').then(c => console.log(c.randomBytes(32).toString('hex')))")"
  echo "[${name}] Phase 2 contribution..."
  "${SNARKJS_BIN}" zkey contribute "${zkey0}" "${zkey1}" \
    --name="NoirYield-BNB Hackathon Phase2 Contributor 1" \
    -e="${entropy}"

  echo "[${name}] Phase 2 final beacon..."
  "${SNARKJS_BIN}" zkey beacon "${zkey1}" "${zkey_final}" \
    "${BEACON_HASH}" "${BEACON_EXP}" \
    -n="NoirYield-BNB Final Beacon"

  echo "[${name}] Verifying final zkey against R1CS and ptau..."
  "${SNARKJS_BIN}" zkey verify "${r1cs}" "${PTAU_FILE}" "${zkey_final}"

  echo "[${name}] Exporting verification key JSON..."
  "${SNARKJS_BIN}" zkey export verificationkey "${zkey_final}" "${vkey}"

  echo "[${name}] Exporting Solidity verifier as ${verifier_name}.sol..."
  "${SNARKJS_BIN}" zkey export solidityverifier "${zkey_final}" "${sol}"

  node -e "
    import('node:fs').then(fs => {
      const path = process.argv[1];
      const contractName = process.argv[2];
      let src = fs.readFileSync(path, 'utf8');
      if (!src.includes('contract Groth16Verifier')) {
        throw new Error('Expected contract Groth16Verifier in ' + path);
      }
      src = src.replace(/pragma solidity\s+[^;]+;/, 'pragma solidity ^0.8.24;');
      src = src.replace(/\bcontract Groth16Verifier\b/g, 'contract ' + contractName);
      fs.writeFileSync(path, src);
    });
  " "${sol}" "${verifier_name}"

  echo "[${name}] Done: ${BUILD_DIR}/${name}_js/${name}.wasm, ${zkey_final}, ${vkey}, ${sol}"
}

compile_circuit "NoirYieldSpend"
compile_circuit "NoirYieldAudit"

echo ""
echo "[build-circuits] All circuits built and verified."
