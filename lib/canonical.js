// Text that is the same for the same content, whatever order its keys are in.
// A field that is null was cleared, so it is the same as one that isn't there.
export const canonical = (value) =>
  JSON.stringify(value ?? null, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([, field]) => field != null)
            .sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
