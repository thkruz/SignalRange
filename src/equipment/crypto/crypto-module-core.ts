import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import { missionNowMs } from '@app/simulation/mission-clock';
import { type EncryptorMode, LinkEncryptor, type LinkEncryptorState, type TrafficKeyStatus } from '@klgs/equipment';
import type { CryptoState, RxCryptoState, TxCryptoState } from './crypto-types';

const DEFAULT_KEY = { id: 'FOXTROT-2024-0293', validDays: 90, daysLeft: 62 };
const ZEROIZED_KEY_ID = 'ZEROIZED';

/**
 * The payload crypto of the ground station: one unit, one traffic key for both directions, shared by the TX chain and
 * RX analysis panels. The unit itself is klgs' `LinkEncryptor`; this class adds the scenario's hooks, the events and
 * the checkpoint. Key life runs on the mission clock, so it survives a time skip.
 */
export class CryptoModule {
  private static instance_: CryptoModule | null = null;

  private readonly unit_ = new LinkEncryptor({}, { nowMs: missionNowMs });
  private readonly boundUpdateHandler_: () => void;
  /** What the last event reported, so that aging is announced once. */
  private lastSeen_: { status: TrafficKeyStatus; daysLeft: number };

  private constructor() {
    this.unit_.loadKey(DEFAULT_KEY.id, DEFAULT_KEY.validDays);
    this.unit_.setKeyLifeLeftDays(DEFAULT_KEY.daysLeft);
    this.lastSeen_ = this.keyReading_();
    this.boundUpdateHandler_ = this.update_.bind(this);
    EventBus.getInstance().on(Events.UPDATE, this.boundUpdateHandler_);
  }

  static getInstance(): CryptoModule {
    CryptoModule.instance_ ??= new CryptoModule();
    return CryptoModule.instance_;
  }

  /** Non-creating probe: checkpoint capture must not spawn the module. */
  static hasInstance(): boolean {
    return CryptoModule.instance_ !== null;
  }

  static resetInstance(): void {
    CryptoModule.instance_?.dispose();
    CryptoModule.instance_ = null;
  }

  dispose(): void {
    EventBus.getInstance().off(Events.UPDATE, this.boundUpdateHandler_);
  }

  get state(): CryptoState {
    const { state } = this.unit_;
    return {
      keyId: state.key?.id ?? ZEROIZED_KEY_ID,
      algorithm: state.algorithm,
      keyStatus: this.unit_.keyStatus,
      keyExpiresInDays: this.unit_.keyDaysLeft,
      keyLoadedAt: state.key?.loadedAtMs ?? 0,
      keyValidDays: state.key?.validDays ?? 0,
      txMode: state.txMode,
      txAuthTagValid: this.unit_.isTxAuthenticated,
      rxMode: state.rxMode,
      rxAuthTagVerified: this.unit_.isRxAuthenticated,
      rxDecryptionSuccess: this.unit_.isDecrypting,
      isZeroized: state.key === null,
      lastZeroizeTime: state.zeroizedAtMs,
    };
  }

  getTxState(): TxCryptoState {
    const s = this.state;
    return {
      encryptionMode: s.txMode,
      encryptionAlgorithm: s.algorithm,
      encryptionKeyId: s.keyId,
      encryptionKeyStatus: s.keyStatus,
      encryptionExpiresInDays: s.keyExpiresInDays,
      encryptionAuthTagVerified: s.txAuthTagValid,
    };
  }

  getRxState(): RxCryptoState {
    const s = this.state;
    return {
      decryptionMode: s.rxMode,
      decryptionAlgorithm: s.algorithm,
      decryptionKeyId: s.keyId,
      decryptionKeyStatus: s.keyStatus,
      decryptionExpiresInDays: s.keyExpiresInDays,
      decryptionAuthTagVerified: s.rxAuthTagVerified,
      decryptionSuccess: s.rxDecryptionSuccess,
    };
  }

  /** Mission milliseconds until the key expires. Infinity without a key. */
  getKeyLifeRemainingMs(): number {
    return this.unit_.keyLifeLeftMs ?? Infinity;
  }

  getCheckpointState(): Record<string, unknown> {
    return { ...this.state };
  }

  /** Reads the saved panel values, the format of every checkpoint so far. Silent: a resume is not an event. */
  restoreCheckpointState(snapshot: Record<string, unknown> | undefined): void {
    if (!snapshot || typeof snapshot !== 'object') {
      return;
    }
    const saved = { ...this.state, ...(snapshot as Partial<CryptoState>) };
    const state: LinkEncryptorState = {
      algorithm: saved.algorithm,
      txMode: saved.txMode,
      rxMode: saved.rxMode,
      key: saved.isZeroized ? null : { id: saved.keyId, loadedAtMs: saved.keyLoadedAt, validDays: saved.keyValidDays },
      isRotationDue: saved.keyStatus === 'Pending Rotation',
      isFarEndKeyDifferent: saved.keyStatus === 'Mismatch',
      zeroizedAtMs: saved.lastZeroizeTime,
    };
    this.unit_.restore({ state });
    this.lastSeen_ = this.keyReading_();
  }

  handleTxModeChange(mode: EncryptorMode): void {
    if (this.unit_.setMode('tx', mode)) this.emitStateChanged_();
  }

  handleRxModeChange(mode: EncryptorMode): void {
    if (this.unit_.setMode('rx', mode)) this.emitStateChanged_();
  }

  handleKeyRotation(newKeyId: string, validDays: number = DEFAULT_KEY.validDays): void {
    const previousKeyId = this.state.keyId;
    this.unit_.loadKey(newKeyId, validDays);
    EventBus.getInstance().emit(Events.CRYPTO_KEY_ROTATED, { keyId: newKeyId, previousKeyId, timestamp: Date.now() });
    this.emitStateChanged_();
  }

  /** Emergency key destruction. The unit needs a new key and its modes set before it works again. */
  zeroize(reason: 'manual' | 'auto' | 'scenario' = 'manual'): void {
    this.unit_.zeroize();
    EventBus.getInstance().emit(Events.CRYPTO_ZEROIZED, { timestamp: Date.now(), reason });
    this.emitStateChanged_();
  }

  /** The far end moved to another key: the downlink no longer decrypts. */
  injectKeyMismatch(): void {
    this.unit_.state.isFarEndKeyDifferent = true;
    this.emitStateChanged_();
  }

  /** The key the scenario starts with. Omitted fields keep the default key's values. */
  seedKeyMaterial(seed: { keyId?: string; pendingRotation?: boolean; expiresInDays?: number }): void {
    const { state } = this.unit_;
    if (state.key && seed.keyId !== undefined) state.key.id = seed.keyId;
    if (seed.expiresInDays !== undefined) this.unit_.setKeyLifeLeftDays(seed.expiresInDays);
    if (seed.pendingRotation) state.isRotationDue = true;
    this.emitStateChanged_();
  }

  private keyReading_(): { status: TrafficKeyStatus; daysLeft: number } {
    return { status: this.unit_.keyStatus, daysLeft: this.unit_.keyDaysLeft };
  }

  private update_(): void {
    const { status, daysLeft } = this.keyReading_();
    if (status === this.lastSeen_.status && daysLeft === this.lastSeen_.daysLeft) return;
    if (status === 'Expired' && this.lastSeen_.status !== 'Expired') {
      EventBus.getInstance().emit(Events.CRYPTO_KEY_EXPIRED, { keyId: this.state.keyId, timestamp: Date.now() });
    }
    this.emitStateChanged_();
  }

  private emitStateChanged_(): void {
    this.lastSeen_ = this.keyReading_();
    const { keyId, algorithm, keyStatus, txMode, rxMode } = this.state;
    EventBus.getInstance().emit(Events.CRYPTO_STATE_CHANGED, { keyId, algorithm, keyStatus, txMode, rxMode });
  }
}
