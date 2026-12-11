export const chapters = ['Meet Amina', 'The request', 'Community terms', 'First access', 'The return', 'Offline choice'];

export const guideSteps = [
  [0, 'Meet Amina', 'Amina contributed information to a fictional mental health research initiative because she wanted her community to have better access to support. Now a university team wants to use information from that initiative to develop an AI-powered mental health support tool.', 'See the research request', 'start'],
  [1, 'A university team asks to use the data', 'The custodian holds the records. The team is asking for temporary academic access, with no sharing outside the request.', 'Send the academic request', 'submit'],
  [2, 'The community can set a condition', 'The representative asks the team to return its findings in an accessible format and sets a deadline for a community briefing.', 'Propose the community terms', 'counter'],
  [2, 'The team decides whether to accept', 'Accepting commits the university team to the findings plan and the later briefing.', 'Accept the community terms', 'accept'],
  [2, 'Consultation is part of approval', 'In this fictional session, the representative records an open meeting and a way to take part without internet access.', 'Record consultation', 'consult'],
  [2, 'The representative approves the terms', 'Collective approval gives the project permission to proceed to other checks. Each person still controls permission for their own record.', 'Approve the agreed terms', 'approve'],
  [2, 'The custodian makes an independent check', 'The custodian records institutional clearance for this fictional academic use.', 'Record independent clearance', 'clear'],
  [3, 'The team submits a plan to share findings', 'The first benefit is a plain-language findings plan. This is a prewritten fictional example.', 'Submit the findings plan', 'plan'],
  [3, 'The community reviews the plan', 'The representative verifies that the plan meets the agreed condition for first access.', 'Verify the findings plan', 'verifyPlan'],
  [3, 'Issue a temporary access key', 'A data passport is a temporary key. It is valid for this request and the server checks the conditions each time it is used.', 'Issue the temporary key', 'issue'],
  [3, 'See what the team can retrieve', 'The custodian applies all checks, including individual permission, before returning eligible synthetic records.', 'Try the temporary key', 'retrieve', 200],
  [4, 'The team needs more time', 'The community briefing must be verified when it comes due. Request a new key to see how this condition is enforced.', 'Request more access', 'renew'],
  [4, 'An outstanding benefit can block renewal', 'Wait until the briefing is due, then see what happens when the team tries to renew without evidence.', 'Check whether access can be renewed', 'issue', 403],
  [4, 'The team submits a briefing receipt', 'This fictional receipt is evidence that the agreed briefing took place.', 'Submit the briefing receipt', 'briefing'],
  [4, 'The community verifies what it received', 'The community representative assesses the receipt. The team’s submission alone cannot unlock renewal.', 'Verify the briefing receipt', 'verifyBriefing'],
  [4, 'The custodian can now renew access', 'With the due benefit verified, the server checks the request again and can issue a new key.', 'Issue the renewed key', 'issue'],
  [4, 'Confirm the renewed key works', 'Keep this key for the final check. You’ll try the same key after the contributor makes a choice.', 'Try the renewed key', 'retrieve', 200],
  [5, 'Amina wants to change her mind', 'Open a private contributor screen. The next steps show how a decision can be saved even when the connection is down.', 'Prepare the private screen', 'handoff'],
  [5, 'Make a choice as Amina', 'Choose how you want to try the withdrawal. Keep this tab open so the team can try the same key again.', 'Open the private contributor screen', 'contributor'],
  [5, 'Try the same key again', 'The custodian checks permissions again on each request. The contributor screen shows whether this browser received a receipt. This screen only shows what the repository can release.', 'Try the same key', 'retrieve', 403],
];
