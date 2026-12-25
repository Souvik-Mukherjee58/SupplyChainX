// Purpose: Outbox, processed-job and dead-letter collections that make background work exactly-once and replayable.
// @ts-check
import mongoose from 'mongoose';
import { DLQ_STATUSES } from '@supplychainx/shared/domain';

const outboxEventSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    eventType: {
      type: String,
      required: true,
      index: true,
    },
    eventKey: {
      type: String,
      required: true,
    },
    // Events with the same aggregateKey are processed one at a time, in creation order
    // (dispatchOutboxEvents). Null means the event orders against nothing.
    aggregateKey: {
      type: String,
      default: null,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    requestId: {
      type: String,
      default: null,
    },
    // G6: false when a dead letter of this event must not hold back the later events of its
    // aggregate (they are independent work, still run one at a time while live).
    parkOnDeadLetter: {
      type: Boolean,
      default: true,
    },
    status: {
      type: String,
      enum: ['PENDING', 'DISPATCHED', 'COMPLETED', 'DEAD_LETTER'],
      default: 'PENDING',
      index: true,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastError: {
      type: String,
      default: null,
    },
    dispatchedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

outboxEventSchema.index({ orgId: 1, eventKey: 1 }, { unique: true });
outboxEventSchema.index({ status: 1, createdAt: 1 });
// The relay's per-tenant queries (fairness across tenants, queues/repository.js).
outboxEventSchema.index({ status: 1, orgId: 1, createdAt: 1, _id: 1 });
outboxEventSchema.index({ aggregateKey: 1, status: 1 });
// F28: completed events are kept 30 days (for tracing), then removed. Pending, in-flight and
// dead-lettered events never expire.
outboxEventSchema.index(
  { updatedAt: 1 },
  { expireAfterSeconds: 30 * 86400, partialFilterExpression: { status: 'COMPLETED' } }
);

export const OutboxEvent = mongoose.model('OutboxEvent', outboxEventSchema);

const processedJobSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    queueName: {
      type: String,
      required: true,
    },
    jobId: {
      type: String,
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
    },
    status: {
      type: String,
      enum: ['COMPLETED'],
      default: 'COMPLETED',
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    completedAt: {
      type: Date,
      default: Date.now,
    },
    // B2: a side effect that runs after commit (e.g. a real-time publish). PENDING is written in
    // the job's transaction and set to DONE once it succeeds, so a redelivery retries only it.
    // null for jobs without one (and for rows written before this field existed).
    postCommit: {
      type: String,
      enum: ['PENDING', 'DONE', null],
      default: null,
    },
    // F28: when the ledger row may go (TTL). Set once nothing is left to do for the job, that is
    // at completion, or when a pending after-commit step is done; never while it is pending.
    expiresAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

processedJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ProcessedJob = mongoose.model('ProcessedJob', processedJobSchema);

const deadLetterRecordSchema = new mongoose.Schema(
  {
    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      index: true,
    },
    queueName: {
      type: String,
      required: true,
    },
    jobName: {
      type: String,
      required: true,
    },
    jobId: {
      type: String,
      required: true,
    },
    idempotencyKey: {
      type: String,
      required: true,
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    requestId: {
      type: String,
      default: null,
    },
    attemptsMade: {
      type: Number,
      required: true,
      min: 0,
    },
    errorMessage: {
      type: String,
      required: true,
    },
    // H5 / A12: which step failed. 'post_commit': the work committed and only its after-commit
    // publish failed, so a replay publishes again and does not run the work. 'none' (review R9):
    // the work committed and was published; the job failed after that, so nothing is replayed.
    failedStep: {
      type: String,
      enum: ['work', 'post_commit', 'none'],
      default: 'work',
    },
    status: {
      type: String,
      enum: DLQ_STATUSES,
      default: 'PENDING',
      index: true,
    },
    replayedAt: {
      type: Date,
      default: null,
    },
    replayedByUserId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    failedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

deadLetterRecordSchema.index({ orgId: 1, failedAt: -1 });

export const DeadLetterRecord = mongoose.model('DeadLetterRecord', deadLetterRecordSchema);
