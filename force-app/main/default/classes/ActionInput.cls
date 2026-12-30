/** Checks shared by the actions that the agent calls. */
public with sharing class ActionInput {
  /** The agent calls an action for one quote at a time, and each call locks it. */
  public static Object single(List<Object> inputs) {
    if (inputs.size() != 1) {
      throw new IllegalArgumentException('Send exactly one request per call.');
    }
    return inputs[0];
  }

  /** Null for a malformed id, which is then handled as a missing record. */
  public static Id toId(String value) {
    return value instanceof Id ? (Id) value : null;
  }
}
