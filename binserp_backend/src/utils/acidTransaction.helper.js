import mongoose from "mongoose";
import { AsyncLocalStorage } from "async_hooks";

/**
 * Application-wide MongoDB ACID Transaction Helper (Zero-Breaking Multi-Tenant Design)
 *
 * - Auto-detects whether the connected MongoDB topology supports multi-document ACID
 *   transactions (Atlas, Sharded Cluster, or Replica Set `--replSet rs0`).
 * - When supported: executes `workFn(session)` inside a true MongoDB ACID transaction
 *   (`session.withTransaction` with snapshot readConcern & majority writeConcern, plus
 *   automatic retry on TransientTransactionError / UnknownTransactionCommitResult).
 * - When connected to a standalone MongoDB (e.g. local dev without `--replSet rs0`):
 *   gracefully runs `workFn(null)` with a one-time startup warning so nothing breaks.
 * - Supports nested calls via AsyncLocalStorage (reuses outer session cleanly).
 */

const transactionStorage = new AsyncLocalStorage();

let txSupportState = "unknown"; // 'unknown' | 'supported' | 'unsupported'
let warnedStandalone = false;

/**
 * Probes MongoDB topology once after mongoose.connect() to detect Replica Set / mongos support.
 */
export const initTransactionCapability = async () => {
  try {
    const db = mongoose.connection?.db;
    if (!db) return false;
    const hello = await db.admin().command({ hello: 1 });
    const supported = Boolean(hello?.setName || hello?.msg === "isdbgrid");
    txSupportState = supported ? "supported" : "unsupported";
    if (supported) {
      console.log(`✅ [ACID] MongoDB Replica Set/Sharded topology detected (${hello.setName || "mongos"}) — Multi-document ACID transactions ENABLED.`);
    } else if (!warnedStandalone) {
      warnedStandalone = true;
      console.warn("⚠️ [ACID] Standalone MongoDB detected (no replica set). Atomic single-doc guards remain active; enable `--replSet rs0` or use Atlas for full multi-document ACID rollback.");
    }
    return supported;
  } catch (err) {
    console.warn("[ACID] Could not probe MongoDB topology, will auto-detect on first transaction:", err.message);
    return false;
  }
};

/**
 * Returns the active MongoDB ClientSession (explicitly passed or inherited from AsyncLocalStorage).
 */
export const getActiveSession = (explicitSession = null) => {
  if (explicitSession) return explicitSession;
  return transactionStorage.getStore()?.session || null;
};

/**
 * Returns an options object with `{ session }` attached ONLY when a session is active.
 * Safe for all Mongoose queries: `.findOne(q, null, sessionOpts(session))`, `.save(sessionOpts(session))`,
 * `Model.create([doc], sessionOpts(session))`, `Model.findOneAndUpdate(q, u, sessionOpts(session, { new: true }))`.
 */
export const sessionOpts = (explicitSession = null, extra = {}) => {
  const s = getActiveSession(explicitSession);
  return s ? { ...extra, session: s } : { ...extra };
};

/**
 * Executes an async multi-write unit of work inside a MongoDB ACID transaction
 * on the request's tenant connection (or default connection).
 *
 * - If already inside an active transaction, reuses the outer session directly.
 * - Automatically aborts & rolls back all writes if `workFn` throws any error.
 * - Gracefully degrades on standalone MongoDB without breaking requests.
 *
 * @param {object} req - Express request (uses `req.tenantConnection || mongoose.connection`)
 * @param {(session: import('mongoose').ClientSession | null) => Promise<T>} workFn
 * @returns {Promise<T>}
 */
export const withAcidTransaction = async (req, workFn) => {
  // 1. Reuse outer transaction if nested
  const existingSession = transactionStorage.getStore()?.session;
  if (existingSession) {
    return await workFn(existingSession);
  }

  // 2. Lazy probe if startup detection hasn't run yet
  if (txSupportState === "unknown" && mongoose.connection?.readyState === 1) {
    await initTransactionCapability();
  }

  // 3. Standalone MongoDB fallback (zero breaking)
  if (txSupportState === "unsupported") {
    return await workFn(null);
  }

  const conn = req?.tenantConnection || mongoose.connection;
  let session = null;

  try {
    session = await conn.startSession();
    let result;
    await session.withTransaction(
      async () => {
        result = await transactionStorage.run({ session }, async () => {
          return await workFn(session);
        });
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      }
    );
    return result;
  } catch (err) {
    // Detect standalone MongoDB error (code 20 / IllegalOperation: Transaction numbers are only allowed on a replica set member or mongos)
    const msg = String(err?.message || "");
    const isStandaloneTxError =
      err?.code === 20 ||
      err?.codeName === "IllegalOperation" ||
      msg.includes("Transaction numbers are only allowed on a replica set") ||
      msg.includes("sessions are not supported");

    if (isStandaloneTxError) {
      txSupportState = "unsupported";
      if (!warnedStandalone) {
        warnedStandalone = true;
        console.warn("⚠️ [ACID] MongoDB server does not support transactions (standalone). Falling back gracefully with atomic single-doc guards.");
      }
      return await workFn(null);
    }

    // Re-throw all real application/validation/conflict errors (transaction is already aborted by MongoDB)
    throw err;
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch (_) {}
    }
  }
};
