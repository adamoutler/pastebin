'use strict';

var net = require('net');

var FALLBACK_AUTHORITY = '<Domain or IP>:<port>';
var ORIGIN_RE = /^https?:\/\/(?:[a-z0-9.\-]+|\[[0-9a-fA-F:]+\])(?::[1-9][0-9]{0,4})?$/;
var DNS_LABEL_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
var IPV6_HOST_RE = /^\[([0-9a-fA-F:]+)\](?::([1-9][0-9]{0,4}))?$/;
var HOST_PORT_RE = /^([A-Za-z0-9.\-]+)(?::([1-9][0-9]{0,4}))?$/;
var ALLOWED_HOST_CHARS_RE = /^[A-Za-z0-9.\-:\[\]]+$/;

function isValidPort(portStr) {
  if (!portStr) {
    return null;
  }
  var portNum = Number(portStr);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return false;
  }
  return portNum;
}

function isAllZeroIpv6(addr) {
  var groups = addr.split(':');
  for (var i = 0; i < groups.length; i++) {
    if (groups[i] !== '' && !/^0+$/.test(groups[i])) {
      return false;
    }
  }
  return true;
}

function isLoopbackIpv6(addr) {
  var lower = addr.toLowerCase();
  if (lower === '::1') {
    return true;
  }
  var parts = lower.split('::');
  if (parts.length > 2) {
    return false;
  }
  var expanded = [];
  if (parts.length === 2) {
    var left = parts[0] ? parts[0].split(':') : [];
    var right = parts[1] ? parts[1].split(':') : [];
    var missing = 8 - left.length - right.length;
    if (missing < 1) {
      return false;
    }
    expanded = left;
    for (var m = 0; m < missing; m++) {
      expanded.push('0');
    }
    expanded = expanded.concat(right);
  } else {
    expanded = lower.split(':');
  }
  if (expanded.length !== 8) {
    return false;
  }
  for (var j = 0; j < 7; j++) {
    if (!/^0+$/.test(expanded[j])) {
      return false;
    }
  }
  return /^0*1$/.test(expanded[7]);
}

function isIpv4MappedIpv6(addr) {
  var lower = addr.toLowerCase();
  if (lower.indexOf('::ffff:') === 0) {
    return true;
  }
  var parts = lower.split('::');
  var expanded = null;
  if (parts.length === 2) {
    var left = parts[0] ? parts[0].split(':') : [];
    var right = parts[1] ? parts[1].split(':') : [];
    var missing = 8 - left.length - right.length;
    if (missing >= 1) {
      expanded = left.slice();
      for (var m = 0; m < missing; m++) {
        expanded.push('0');
      }
      expanded = expanded.concat(right);
    }
  } else if (parts.length === 1) {
    expanded = lower.split(':');
  }
  if (expanded && expanded.length === 8) {
    var zerosOk = true;
    for (var j = 0; j < 5; j++) {
      if (!/^0+$/.test(expanded[j])) {
        zerosOk = false;
        break;
      }
    }
    if (zerosOk && /^ffff$/i.test(expanded[5])) {
      return true;
    }
  }
  return false;
}

function validateHostHeader(rawHost) {
  if (typeof rawHost !== 'string') {
    return null;
  }
  if (rawHost.length === 0 || rawHost.length > 259) {
    return null;
  }
  if (!ALLOWED_HOST_CHARS_RE.test(rawHost)) {
    return null;
  }

  var ipv6Match = IPV6_HOST_RE.exec(rawHost);
  if (ipv6Match) {
    var inner = ipv6Match[1];
    var ipv6Port = isValidPort(ipv6Match[2]);
    if (ipv6Port === false) {
      return null;
    }
    if (!net.isIPv6(inner) || isAllZeroIpv6(inner) || isIpv4MappedIpv6(inner)) {
      return null;
    }
    return {
      hostname: '[' + inner.toLowerCase() + ']',
      port: ipv6Port,
      isIpv6: true
    };
  }

  var hostMatch = HOST_PORT_RE.exec(rawHost);
  if (!hostMatch) {
    return null;
  }
  var host = hostMatch[1];
  var port = isValidPort(hostMatch[2]);
  if (port === false) {
    return null;
  }

  if (net.isIPv4(host)) {
    if (host === '0.0.0.0') {
      return null;
    }
    return {
      hostname: host,
      port: port,
      isIpv6: false
    };
  }

  var lowerHost = host.toLowerCase();
  if (lowerHost.length > 253 || !DNS_LABEL_RE.test(lowerHost)) {
    return null;
  }
  var labels = lowerHost.split('.');
  if (/^\d+$/.test(labels[labels.length - 1])) {
    return null;
  }
  return {
    hostname: lowerHost,
    port: port,
    isIpv6: false
  };
}

function normalizeLocalAddress(addr) {
  if (typeof addr !== 'string' || !addr) {
    return null;
  }
  var normalized = addr;
  if (/^::ffff:/i.test(normalized)) {
    var candidate = normalized.substring(7);
    if (net.isIPv4(candidate)) {
      normalized = candidate;
    }
  }
  if (net.isIPv4(normalized)) {
    if (normalized === '0.0.0.0' || /^127\./.test(normalized)) {
      return null;
    }
    return {
      hostname: normalized,
      isIpv6: false
    };
  }
  if (net.isIPv6(normalized)) {
    if (isAllZeroIpv6(normalized) || isLoopbackIpv6(normalized) || isIpv4MappedIpv6(normalized)) {
      return null;
    }
    return {
      hostname: '[' + normalized.toLowerCase() + ']',
      isIpv6: true
    };
  }
  return null;
}

function formatAuthority(hostname, port, protocol) {
  if (port && !((protocol === 'http' && port === 80) || (protocol === 'https' && port === 443))) {
    return hostname + ':' + port;
  }
  return hostname;
}

function parsePublicBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return null;
  }
  var match = /^(https?):\/\/([^\/?#]+)\/*$/i.exec(rawUrl.trim());
  if (!match) {
    return null;
  }
  var protocol = match[1].toLowerCase();
  var parsedHost = validateHostHeader(match[2]);
  if (!parsedHost) {
    return null;
  }
  var authority = formatAuthority(parsedHost.hostname, parsedHost.port, protocol);
  var baseUrl = protocol + '://' + authority;
  if (!ORIGIN_RE.test(baseUrl)) {
    return null;
  }
  return {
    baseUrl: baseUrl,
    isFallback: false,
    protocol: protocol,
    authority: authority
  };
}

function resolveProtocol(request, defaultProto) {
  var headers = (request && request.headers) || {};
  var xfp = headers['x-forwarded-proto'];
  if (typeof xfp === 'string' && xfp.length > 0) {
    var first = xfp.split(',')[0].trim().toLowerCase();
    if (first === 'http' || first === 'https') {
      return first;
    }
  }
  if (request && request.socket && request.socket.encrypted) {
    return 'https';
  }
  return defaultProto === 'https' ? 'https' : 'http';
}

function buildFallback(protocol) {
  return {
    baseUrl: protocol + '://' + FALLBACK_AUTHORITY,
    isFallback: true,
    protocol: protocol,
    authority: FALLBACK_AUTHORITY
  };
}

function resolveBaseUrl(request, options) {
  var opts = options || {};
  var defaultProto = opts.defaultProto === 'https' ? 'https' : 'http';
  var defaultPort = Number(opts.port) || 7777;
  var allowXForwardedHost = opts.allowXForwardedHost !== undefined
    ? !!opts.allowXForwardedHost
    : (process.env.TRUST_X_FORWARDED_HOST === 'true');
  var publicBaseUrl = opts.publicBaseUrl !== undefined
    ? opts.publicBaseUrl
    : process.env.PUBLIC_BASE_URL;

  if (publicBaseUrl) {
    var configured = parsePublicBaseUrl(publicBaseUrl);
    if (configured) {
      return configured;
    }
  }

  var protocol = resolveProtocol(request, defaultProto);
  var headers = (request && request.headers) || {};
  var hasHostHeader = false;
  var rawHost = null;

  if (allowXForwardedHost && headers['x-forwarded-host'] !== undefined && headers['x-forwarded-host'] !== null) {
    hasHostHeader = true;
    rawHost = String(headers['x-forwarded-host']).split(',')[0].trim();
  } else if (headers.host !== undefined && headers.host !== null) {
    hasHostHeader = true;
    rawHost = String(headers.host);
  }

  if (hasHostHeader) {
    var parsed = validateHostHeader(rawHost);
    if (!parsed) {
      // Never fall back to socket.localAddress on a hostile or malformed Host header.
      return buildFallback(protocol);
    }
    var authority = formatAuthority(parsed.hostname, parsed.port, protocol);
    var baseUrl = protocol + '://' + authority;
    if (!ORIGIN_RE.test(baseUrl)) {
      return buildFallback(protocol);
    }
    return {
      baseUrl: baseUrl,
      isFallback: false,
      protocol: protocol,
      authority: authority
    };
  }

  var localAddr = request && request.socket && request.socket.localAddress;
  var norm = normalizeLocalAddress(localAddr);
  if (norm) {
    var socketPort = request && request.socket && request.socket.localPort;
    var portNum = Number(socketPort);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      portNum = defaultPort;
    }
    var localAuthority = formatAuthority(norm.hostname, portNum, protocol);
    var localBaseUrl = protocol + '://' + localAuthority;
    if (ORIGIN_RE.test(localBaseUrl)) {
      return {
        baseUrl: localBaseUrl,
        isFallback: false,
        protocol: protocol,
        authority: localAuthority
      };
    }
  }

  return buildFallback(protocol);
}

module.exports = {
  FALLBACK_AUTHORITY: FALLBACK_AUTHORITY,
  ORIGIN_RE: ORIGIN_RE,
  resolveBaseUrl: resolveBaseUrl,
  validateHostHeader: validateHostHeader,
  normalizeLocalAddress: normalizeLocalAddress
};
