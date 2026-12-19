// Errors that come from bad input rather than a server fault: a referenced row that doesn't exist
// (or a row still in use), a duplicate unique value, a value SQLite cannot bind (NaN, Infinity, an
// object), or an update with nothing to set. Route catch blocks and the last-stop handler in app.ts
// answer these with a 4xx and a `code` instead of a 500. Real validation in the route comes first;
// this is the safety net for what slips past it.

export interface ClientError {
  status: number;
  body: { error: string; code: string };
}

function errorTexts(err: unknown): string {
  const parts: string[] = [];
  let cur: any = err;
  for (let depth = 0; cur && depth < 5; depth++) {
    parts.push(String(cur.code ?? ""), String(cur.message ?? cur));
    cur = cur.cause;
  }
  return parts.join(" ");
}

export function clientError(err: unknown): ClientError | null {
  const text = errorTexts(err);
  if (/SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY|UNIQUE constraint failed/i.test(text)) {
    return { status: 409, body: { error: "هذا السجل موجود مسبقاً", code: "DUPLICATE" } };
  }
  if (/SQLITE_CONSTRAINT_FOREIGNKEY|FOREIGN KEY constraint failed/i.test(text)) {
    return {
      status: 409,
      body: { error: "لا يمكن تنفيذ العملية: السجل يشير إلى سجل غير موجود أو مستخدم في سجلات أخرى", code: "INVALID_REFERENCE" },
    };
  }
  if (/finite numbers|Unsupported type of value|can only bind/i.test(text)) {
    return { status: 400, body: { error: "قيمة غير صالحة في البيانات المرسلة", code: "INVALID_INPUT" } };
  }
  if (/No values to set/i.test(text)) {
    return { status: 400, body: { error: "لا توجد بيانات للتعديل", code: "NOTHING_TO_UPDATE" } };
  }
  return null;
}
