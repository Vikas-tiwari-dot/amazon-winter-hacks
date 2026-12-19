// Validates req.body / req.query / req.params with a Zod schema.
// Parsed values land on req.valid.<part> (Express 5 makes req.query read-only).
export const validate = (schemas) => (req, res, next) => {
  req.valid = req.valid || {};
  for (const part of ['params', 'query', 'body']) {
    if (schemas[part]) req.valid[part] = schemas[part].parse(req[part] ?? {});
  }
  next();
};
