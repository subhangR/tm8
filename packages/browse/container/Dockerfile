# Operator supplies an already-reviewed, preloaded digest containing node,
# playwright-core 1.58.2 and its compatible browser. Never built/pulled on prod.
ARG BROWSE_BASE
FROM ${BROWSE_BASE}
USER 1000:1000
ENV HOME=/tmp
WORKDIR /opt/tm8-browse
# The approved worker implements the private pipe transport and deadline watchdog.
# Missing worker/image/isolation attestation makes ContainerDriver refuse.
ENTRYPOINT ["node", "/opt/tm8-browse/worker.mjs"]
