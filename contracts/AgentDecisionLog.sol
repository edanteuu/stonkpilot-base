// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title AgentDecisionLog
/// @notice On-chain decision journal for the StonkPilot research agent.
///         Every daily brief the agent publishes is hashed (SHA-256 of the
///         canonical brief JSON) and anchored here on Base Sepolia, so anyone
///         can verify that a brief existed at a given time and was not edited
///         after the fact. Testnet only — no funds, no trading.
contract AgentDecisionLog {
    struct Decision {
        uint256 timestamp;
        bytes32 briefHash;
        string summary;
        address agent;
    }

    address public immutable agent;
    Decision[] private _decisions;

    event DecisionLogged(
        uint256 indexed index,
        bytes32 indexed briefHash,
        string summary,
        uint256 timestamp
    );

    error NotAgent();

    constructor() {
        agent = msg.sender;
    }

    /// @notice Anchor a new agent brief. Only the agent wallet may log.
    /// @param briefHash SHA-256 of the canonical brief JSON (data/brief.json).
    /// @param summary One-line human summary, e.g. "2026-12-03 brief: MSTRc 20.9%, NFLXc 20.5%, …".
    function logDecision(bytes32 briefHash, string calldata summary) external {
        if (msg.sender != agent) revert NotAgent();
        _decisions.push(
            Decision({
                timestamp: block.timestamp,
                briefHash: briefHash,
                summary: summary,
                agent: msg.sender
            })
        );
        emit DecisionLogged(_decisions.length - 1, briefHash, summary, block.timestamp);
    }

    function getDecisionCount() external view returns (uint256) {
        return _decisions.length;
    }

    function getDecision(uint256 index)
        external
        view
        returns (uint256 timestamp, bytes32 briefHash, string memory summary, address loggedBy)
    {
        Decision storage d = _decisions[index];
        return (d.timestamp, d.briefHash, d.summary, d.agent);
    }

    function getLatest()
        external
        view
        returns (uint256 timestamp, bytes32 briefHash, string memory summary, address loggedBy)
    {
        Decision storage d = _decisions[_decisions.length - 1];
        return (d.timestamp, d.briefHash, d.summary, d.agent);
    }
}
