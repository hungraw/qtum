// Opens the bot's EVM window: a hybrid Cosmos tx, secp256k1 plus ML-DSA-87.
// This mirrors the SDK's signHybridEth, which signs ML-DSA in plain JavaScript (about 11 ms, over a free
// Worker's CPU limit). Here that one signature comes from signer.wasm; everything else is the SDK's own code.
import { hexToBytes, keccak256 } from 'viem';
import { AlgorithmDilithium5, buildHybridSignatureExtension, encodeHybridExtension, hybridSignBytes, openEvmWindowMsg, qorechainRegistry } from '@qorechain/sdk';
import { AuthInfo, SignDoc, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx';
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing';
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys';

const CHAIN_ID = 'qorechain-diana';
const FEE = { amount: [{ denom: 'uqor', amount: '80000' }], gasLimit: 600_000n };

export async function windowStatus(env) {
  return (await fetch(`${env.REST_URL}/qorechain/pqc/v1/evm_window/${env.BOT_COSMOS}`)).json();
}

export async function openWindow(env, signer, { blocks, maxTxs, maxValue, targets }) {
  const { account } = await (await fetch(`${env.REST_URL}/cosmos/auth/v1beta1/accounts/${env.BOT_COSMOS}`)).json();
  const key = hexToBytes(env.BOT_PRIVATE_KEY);

  const messages = [qorechainRegistry().encodeAsAny(openEvmWindowMsg({ sender: env.BOT_COSMOS, blocks, maxTxs, maxValue, allowedTargets: targets }))];
  const publicKey = { typeUrl: '/cosmos.evm.crypto.v1.ethsecp256k1.PubKey', value: PubKey.encode({ key: signer.publicKey(key) }).finish() };
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [{ publicKey, modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } }, sequence: BigInt(account.sequence) }],
      fee: FEE,
    }),
  ).finish();

  const unsignedBody = TxBody.encode(TxBody.fromPartial({ messages })).finish();
  const pqcSignature = signer.mldsaSign(hexToBytes(env.BOT_PQC_SEED), hybridSignBytes('v2', CHAIN_ID, unsignedBody, authInfoBytes));
  const extension = encodeHybridExtension(buildHybridSignatureExtension({ algorithmId: AlgorithmDilithium5, signature: pqcSignature }));
  const bodyBytes = TxBody.encode(TxBody.fromPartial({ messages, extensionOptions: [extension] })).finish();

  const signDoc = SignDoc.encode(SignDoc.fromPartial({ bodyBytes, authInfoBytes, chainId: CHAIN_ID, accountNumber: BigInt(account.account_number) })).finish();
  const signature = signer.ecdsaSign(key, keccak256(signDoc, 'bytes')).slice(0, 64);
  const tx = TxRaw.encode(TxRaw.fromPartial({ bodyBytes, authInfoBytes, signatures: [signature] })).finish();

  const res = await fetch(`${env.REST_URL}/cosmos/tx/v1beta1/txs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tx_bytes: btoa(String.fromCharCode(...tx)), mode: 'BROADCAST_MODE_SYNC' }),
  });
  const { tx_response: r } = await res.json();
  if (!r || r.code !== 0) throw new Error(`window refused: ${r?.code} ${r?.raw_log}`);
  return r.txhash;
}
