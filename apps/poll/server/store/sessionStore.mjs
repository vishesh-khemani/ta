let activeSession = null;

export function startSession(session) { activeSession = session; }
export function endSession()          { activeSession = null; }
export function getSession()          { return activeSession; }
