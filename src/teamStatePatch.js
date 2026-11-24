const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export const diffTeamState = (before, after, path = []) => {
  if (Object.is(before, after)) return [];
  if (before === undefined && isObject(after)) {
    return Object.keys(after).flatMap(key => diffTeamState(undefined, after[key], [...path, key]));
  }
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key =>
      key in after
        ? diffTeamState(before[key], after[key], [...path, key])
        : [{ path: [...path, key], remove: true }]);
  }
  return [{ path, value: after }];
};

export const applyTeamChanges = (state, changes) => {
  let next = state;
  for (const change of changes) {
    if (!Array.isArray(change.path) || !change.path.length) continue;
    const update = (current, depth) => {
      const copy = { ...(isObject(current) ? current : {}) };
      const key = change.path[depth];
      if (depth === change.path.length - 1) {
        if (change.remove) delete copy[key];
        else copy[key] = change.value;
      } else {
        copy[key] = update(copy[key], depth + 1);
      }
      return copy;
    };
    next = update(next, 0);
  }
  return next;
};
