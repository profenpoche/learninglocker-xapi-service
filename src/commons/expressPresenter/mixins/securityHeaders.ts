import { RequestHandler } from 'express';

// En-têtes de sécurité posés à la main : reproduction exacte de helmet 3.23.3 appelé avec
// { frameguard: false }, dans le même ordre. Les versions récentes de helmet ajoutent d'autres
// en-têtes (CSP, COOP, CORP, Origin-Agent-Cluster…) et n'envoient plus
// « X-XSS-Protection: 1; mode=block » : le contrat HTTP changerait.
const HSTS_MAX_AGE = 15552000; // 180 jours, valeur par défaut de hsts 2.2.0.
const FIRST_IE_WITHOUT_XSS_ZERO = 9;
const xssProtectionValue = (userAgent: string | undefined): string => {
  // x-xss-protection 1.3.0 envoie « 0 » aux Internet Explorer antérieurs à la version 9.
  const matches = userAgent ? /msie\s*(\d{1,2})/i.exec(userAgent) : null;
  const isOldInternetExplorer = matches
    ? parseFloat(matches[1]) < FIRST_IE_WITHOUT_XSS_ZERO
    : false;
  return isOldInternetExplorer ? '0' : '1; mode=block';
};

export default (): RequestHandler => {
  return (req, res, next) => {
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.removeHeader('X-Powered-By');
    res.setHeader('Strict-Transport-Security', `max-age=${HSTS_MAX_AGE}; includeSubDomains`);
    res.setHeader('X-Download-Options', 'noopen');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', xssProtectionValue(req.headers['user-agent']));
    next();
  };
};
