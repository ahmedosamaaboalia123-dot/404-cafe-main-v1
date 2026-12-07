import { Sequence } from './sequence.model.js';

export async function nextSequence(name, context = {}) {
  const model = context.sequenceModel ?? Sequence;
  const options = {
    upsert: true,
    new: true,
    setDefaultsOnInsert: true,
    ...(context.session ? { session: context.session } : {})
  };
  const counter = await model.findOneAndUpdate({ _id: name }, { $inc: { value: 1 } }, options);
  return counter.value;
}
