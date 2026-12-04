// Shared question-type definitions. Used by both client (renderer/validator)
// and server (validation on submit, report aggregation).

export const QUESTION_TYPES = {
  SINGLE_CHOICE: 'single_choice',
  MULTI_CHOICE: 'multi_choice',
  LIKERT: 'likert',
  RATING: 'rating',
  TEXT: 'text',
  NUMBER: 'number',
  DATE: 'date',
};

export const CHOICE_TYPES = [QUESTION_TYPES.SINGLE_CHOICE, QUESTION_TYPES.MULTI_CHOICE];

// Validate a single answer against its question definition.
// Returns null if valid, otherwise an error message string.
export function validateAnswer(question, value) {
  const empty = value === undefined || value === null || value === '' ||
    (Array.isArray(value) && value.length === 0);

  if (empty) {
    return question.required ? 'This question is required.' : null;
  }

  switch (question.type) {
    case QUESTION_TYPES.SINGLE_CHOICE: {
      const ok = question.options.some((o) => o.value === value);
      return ok ? null : 'Invalid option selected.';
    }
    case QUESTION_TYPES.MULTI_CHOICE: {
      if (!Array.isArray(value)) return 'Expected a list of options.';
      const allowed = new Set(question.options.map((o) => o.value));
      if (!value.every((v) => allowed.has(v))) return 'Invalid option selected.';
      return null;
    }
    case QUESTION_TYPES.LIKERT:
    case QUESTION_TYPES.RATING: {
      const min = question.min ?? 1;
      const max = question.max ?? 5;
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max) return `Choose a value from ${min} to ${max}.`;
      return null;
    }
    case QUESTION_TYPES.NUMBER: {
      const n = Number(value);
      if (!Number.isFinite(n)) return 'Enter a number.';
      if (question.min !== undefined && n < question.min) return `Must be at least ${question.min}.`;
      if (question.max !== undefined && n > question.max) return `Must be at most ${question.max}.`;
      return null;
    }
    case QUESTION_TYPES.DATE: {
      return Number.isNaN(Date.parse(value)) ? 'Enter a valid date.' : null;
    }
    case QUESTION_TYPES.TEXT: {
      if (typeof value !== 'string') return 'Expected text.';
      const max = question.maxLength ?? 2000;
      return value.length > max ? `Keep it under ${max} characters.` : null;
    }
    default:
      return 'Unknown question type.';
  }
}

// Validate a full response: { [questionId]: value } against a survey's questions.
export function validateResponse(questions, answers) {
  const errors = {};
  for (const q of questions) {
    const err = validateAnswer(q, answers[q.id]);
    if (err) errors[q.id] = err;
  }
  return errors;
}
