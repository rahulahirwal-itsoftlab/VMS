#!/usr/bin/env bash
set -u

# ============================================================
# ITSOFTLAB360 / HRMSM Deployment Script
# ============================================================

# ================================
# CHANGE VERSION ONLY HERE
# ================================
VERSION="1.1.22"


# ============================================================
# ANSI COLOR CODES
# ============================================================

RESET=$'\033[0m'
RED=$'\033[91m'
GREEN=$'\033[92m'
YELLOW=$'\033[93m'
BLUE=$'\033[94m'
MAGENTA=$'\033[95m'
CYAN=$'\033[96m'
WHITE=$'\033[97m'

# ============================================================
# HEADER
# ============================================================

echo
echo "${CYAN}============================================================${RESET}"
echo "${GREEN}           DEPLOYMENT SCRIPT${RESET}"
echo "${CYAN}============================================================${RESET}"
echo
echo "${YELLOW}Version:${RESET} ${GREEN}v${VERSION}${RESET}"
echo

# ============================================================
# GIT ADD
# ============================================================

echo "${BLUE}[1/5]${RESET} ${CYAN}Adding files...${RESET}"

if ! git add .; then
    echo
    echo "${RED}ERROR: Git add failed!${RESET}"
    exit 1
fi

echo "${GREEN}SUCCESS: Files added.${RESET}"
echo

# ============================================================
# GIT COMMIT
# ============================================================

echo "${BLUE}[2/5]${RESET} ${CYAN}Creating commit...${RESET}"

if ! git commit -m "commit-v${VERSION}"; then
    echo
    echo "${RED}ERROR: Git commit failed!${RESET}"
    exit 1
fi

echo "${GREEN}SUCCESS: Commit created.${RESET}"
echo

# ============================================================
# PUSH MAIN
# ============================================================

echo "${BLUE}[3/5]${RESET} ${CYAN}Pushing code to main...${RESET}"

if ! git push origin main; then
    echo
    echo "${RED}ERROR: Git push failed!${RESET}"
    exit 1
fi

echo "${GREEN}SUCCESS: Code pushed to main.${RESET}"
echo

# ============================================================
# CREATE TAG
# ============================================================

echo "${BLUE}[4/5]${RESET} ${CYAN}Creating release tag...${RESET}"

if ! git tag -a "v${VERSION}" -m "Production release v${VERSION}"; then
    echo
    echo "${RED}ERROR: Git tag creation failed!${RESET}"
    exit 1
fi

echo "${GREEN}SUCCESS: Tag v${VERSION} created.${RESET}"
echo

# ============================================================
# PUSH TAG
# ============================================================

echo "${BLUE}[5/5]${RESET} ${CYAN}Pushing release tag...${RESET}"

if ! git push origin "v${VERSION}"; then
    echo
    echo "${RED}ERROR: Tag push failed!${RESET}"
    exit 1
fi

echo "${GREEN}SUCCESS: Tag pushed successfully.${RESET}"
echo

# ============================================================
# SUCCESS
# ============================================================

echo "${GREEN}============================================================${RESET}"
echo "${GREEN}             DEPLOYMENT COMPLETED SUCCESSFULLY!${RESET}"
echo "${GREEN}============================================================${RESET}"
echo
echo "${YELLOW}Released Version:${RESET} ${GREEN}v${VERSION}${RESET}"
