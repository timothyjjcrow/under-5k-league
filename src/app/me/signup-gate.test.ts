import { expect, it } from "vitest";
import { accountSignupGate } from "./signup-gate";

const joining = {
  hasSeason: true, registrationClosed: false, rejoinPaused: false,
  judged: true, linked: false,
  policy: { linkRequired: true, membershipCheckable: true },
};

it.each([
  { hasSeason: false },
  { registrationClosed: true },
  { rejoinPaused: true },
  { judged: false },
  { policy: { linkRequired: false, membershipCheckable: false } },
])("keeps Discord controls on the account card without a checklist (%o)", changes => {
  for (const linked of [false, true]) {
    expect(accountSignupGate({ ...joining, ...changes, linked })).toBe("none");
  }
});

it("preserves all three states for a new signup subject to the Discord rule", () => {
  expect(accountSignupGate(joining)).toBe("link");
  expect(accountSignupGate({ ...joining, linked: true })).toBe("membership");
  expect(accountSignupGate({
    ...joining, linked: true, policy: { linkRequired: true, membershipCheckable: false },
  })).toBe("linked");
});
