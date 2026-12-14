// Candidates are ordered oldest first. Start at the supported minimum and try
// every newer candidate in order. Inconclusive probes abort without skipping it.
export async function findFirstPassing(start, end, probe) {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start
  )
    throw new Error('The search must include a valid supported minimum');
  for (let index = start; index < end; index++) {
    if (!(await probe(index))) continue;
    // Confirm a proposed increase before recommending that older users lose support.
    if (index > start && !(await probe(index)))
      throw new Error('The candidate minimum did not pass its repeat run');
    return index;
  }
  throw new Error(
    'No tested VS Code version passed; investigate the failures before changing the minimum',
  );
}
