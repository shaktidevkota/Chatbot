import { createHash, timingSafeEqual } from 'node:crypto';

function unauthorized(res) {
  return res.status(401).json({ error: 'Administrator authentication is required.' });
}

export function requireLegalRole(...allowedRoles) {
  return (req, res, next) => {
    const principals = req.app.locals.legalAdminPrincipals || [];
    if (principals.length === 0) {
      return res.status(503).json({ error: 'Legal document administration is not configured.' });
    }

    const authorization = req.get('authorization') || '';
    const match = /^Bearer ([^\s]+)$/.exec(authorization);
    if (!match) return unauthorized(res);

    const presentedHash = createHash('sha256').update(match[1], 'utf8').digest();
    let actor = null;
    for (const principal of principals) {
      const expectedHash = Buffer.from(principal.tokenHash, 'hex');
      if (timingSafeEqual(presentedHash, expectedHash)) {
        actor = principal;
      }
    }
    if (!actor) return unauthorized(res);
    if (!allowedRoles.includes(actor.role)) {
      return res.status(403).json({ error: 'This account cannot perform the requested legal-document action.' });
    }

    req.legalActor = { id: actor.actorId, role: actor.role };
    next();
  };
}
