function reject(message) {
  throw new Error(message);
}

export function evaluateSprintAttempt({ authorizeSprint14, authorizeSprint15, authorizeSprint16, runAttempt, reservedAttempts }) {
  const sprint14 = authorizeSprint14 === true;
  const sprint15 = authorizeSprint15 === true;
  const sprint16 = authorizeSprint16 === true;
  if ([sprint14, sprint15, sprint16].filter(Boolean).length !== 1) reject('Exactly one Sprint 14, Sprint 15 or Sprint 16 authorization must be true.');
  if (Number(runAttempt) !== 1) reject('Hosted qualification reruns are not authorized.');
  const sprint = sprint16 ? 'sprint16' : sprint15 ? 'sprint15' : 'sprint14';
  const maximumHostedAttempts = sprint14 ? 2 : 1;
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
  const [, , auth14, auth15, auth16, runAttempt, reservedAttempts] = process.argv;
  try {
    const decision = evaluateSprintAttempt({
      authorizeSprint14: auth14 === 'true',
      authorizeSprint15: auth15 === 'true',
      authorizeSprint16: auth16 === 'true',
      runAttempt,
      reservedAttempts,
    });
    process.stdout.write(`${JSON.stringify(decision)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
