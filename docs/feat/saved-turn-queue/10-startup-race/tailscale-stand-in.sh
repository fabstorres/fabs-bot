#!/bin/sh
echo "$(date +%s.%N) $*" >> ${SCRATCH}/slowts/calls.log
sleep 3
exit 1
