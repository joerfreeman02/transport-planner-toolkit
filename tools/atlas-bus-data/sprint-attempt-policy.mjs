function reject(message) {
  throw new Error(message);
}

export function evaluateSprintAttempt({ authorizeSprint14, authorizeSprint15, runAttempt, reservedAttempts }) {
  const sprint14 = authorizeSprint14 === true;
  const sprint15 = authorizeSprint15 === true;
  if (sprint14 === sprint15) reject('Exactly one Sprint 14 or Sprint 15 authorization must be true.');
  if (Number(runAttempt) !== 1) reject('Hosted qualification reruns are not authorized.');
  const sprint = sprint15 ? 'sprint15' : 'sprint14';
  const maximumHostedAttempts = sprint15 ? 1 : 2;
  const alreadyReserved = Number(reservedAttempts);
  if (!Number.isInteger(alreadyReserved) || alreadyReserved < 0) reject('Hosted attempt reservation count must be a non-negative integer.');
  if (alreadyReserved >= maximumHostedAttempts) reject(`All ${maximumHostedAttempts} ${sprint} hosted attempt(s) are already reserved.`);
  return {
    schema: `atlas-${sprint}-attempt-reservation-v1`,
    sprint,
    attempt: alreadyReserved + 1,
    maximumHostedAttempts,
    freshNationalAcquisitionCount: 0,
    productionEligible: false,
  };
}

if (process.argv[1]?.endsWith('sprint-attempt-policy.mjs')) {
  const [, , auth14, auth15, runAttempt, reservedAttempts] = process.argv;
  try {
    const decision = evaluateSprintAttempt({
      authorizeSprint14: auth14 === 'true',
      authorizeSprint15: auth15 === 'true',
      runAttempt,
      reservedAttempts,
    });
    process.stdout.write(`${JSON.stringify(decision)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
