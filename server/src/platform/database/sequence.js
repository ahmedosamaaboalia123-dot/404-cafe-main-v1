import { Sequence } from './sequence.model.js';
import { resolvePersistenceContext } from './persistence-context.js';

export async function nextSequence(name, context = {}) {
  context = resolvePersistenceContext(context);
  const model = context.sequenceModel ?? Sequence;
  const options = {
    upsert: true,
    new: true,
    setDefaultsOnInsert: true,
    ...(context.session ? { session: context.session } : {})
  };
  const counter = await model.findOneAndUpdate({ _id: name }, { $inc: { value: 1 } }, options);
  if (!Number.isSafeInteger(counter?.value) || counter.value < 1) {
    throw Object.assign(new Error('Invalid sequence counter'), { code: 'SEQUENCE_COUNTER_INVALID' });
  }
  return counter.value;
}
