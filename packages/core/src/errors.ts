export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class ClaimConflictError extends ConflictError {
  constructor(
    message: string,
    public readonly code: 'claim_taken' | 'lease_lost',
  ) {
    super(message);
    this.name = 'ClaimConflictError';
  }
}

export class InvalidTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTransitionError';
  }
}

export class ValidationError extends Error {
  errors: string[];
  constructor(message: string, errors: string[]) {
    super(message);
    this.name = 'ValidationError';
    this.errors = errors;
  }
}

export class UnsupportedCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedCapabilityError';
  }
}

export class MigrationNeededError extends Error {
  orphanedStates: Record<string, number>;
  constructor(message: string, orphanedStates: Record<string, number>) {
    super(message);
    this.name = 'MigrationNeededError';
    this.orphanedStates = orphanedStates;
  }
}
