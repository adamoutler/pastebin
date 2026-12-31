FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    tini \
    chromium \
    imagemagick \
    fonts-urw-base35 \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

ENV CHROMIUM_PATH=/usr/bin/chromium

# Harden ImageMagick policy against remote fetches, risky coders, and resource exhaustion
RUN printf '%s\n' \
    '<?xml version="1.0" encoding="UTF-8"?>' \
    '<!DOCTYPE policymap [' \
    '  <!ELEMENT policymap (policy)*>' \
    '  <!ATTLIST policymap xmlns CDATA #FIXED "">' \
    '  <!ELEMENT policy EMPTY>' \
    '  <!ATTLIST policy xmlns CDATA #FIXED "" domain NMTOKEN #REQUIRED name NMTOKEN #IMPLIED pattern CDATA #IMPLIED rights NMTOKEN #IMPLIED stealth NMTOKEN #IMPLIED value CDATA #IMPLIED>' \
    ']>' \
    '<policymap>' \
    '  <policy domain="resource" name="memory" value="128MiB"/>' \
    '  <policy domain="resource" name="map" value="256MiB"/>' \
    '  <policy domain="resource" name="disk" value="256MiB"/>' \
    '  <policy domain="resource" name="area" value="16MP"/>' \
    '  <policy domain="resource" name="width" value="4096"/>' \
    '  <policy domain="resource" name="height" value="4096"/>' \
    '  <policy domain="resource" name="time" value="15"/>' \
    '  <policy domain="path" rights="none" pattern="@*"/>' \
    '  <policy domain="coder" rights="none" pattern="URL"/>' \
    '  <policy domain="coder" rights="none" pattern="HTTP"/>' \
    '  <policy domain="coder" rights="none" pattern="HTTPS"/>' \
    '  <policy domain="coder" rights="none" pattern="FTP"/>' \
    '  <policy domain="coder" rights="none" pattern="MSL"/>' \
    '  <policy domain="coder" rights="none" pattern="EPHEMERAL"/>' \
    '  <policy domain="coder" rights="none" pattern="SVG"/>' \
    '  <policy domain="coder" rights="none" pattern="MVG"/>' \
    '  <policy domain="coder" rights="none" pattern="PS"/>' \
    '  <policy domain="coder" rights="none" pattern="PS2"/>' \
    '  <policy domain="coder" rights="none" pattern="PS3"/>' \
    '  <policy domain="coder" rights="none" pattern="EPS"/>' \
    '  <policy domain="coder" rights="none" pattern="PDF"/>' \
    '  <policy domain="coder" rights="none" pattern="XPS"/>' \
    '</policymap>' > /etc/ImageMagick-6/policy.xml

WORKDIR /opt/pastebin

COPY package*.json ./
RUN npm ci --omit=dev

COPY . /opt/pastebin/

EXPOSE 7777
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
