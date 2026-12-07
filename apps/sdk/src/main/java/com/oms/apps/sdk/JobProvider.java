package com.oms.apps.sdk;

import java.util.List;
import java.util.Map;

/**
 * Background jobs (Apps v2 A3): implement this on your {@link EnterpriseApp} to run work on a schedule or when an admin
 * presses "Run now". The platform queues each run, runs one at a time per job and company, gives it a time budget,
 * retries failures (1 min, 5 min, 30 min — up to maxAttempts) and keeps the run history the admin sees.
 * Runs have the company and this app's settings in the {@link AppContext}; there is no signed-in user.
 */
public interface JobProvider {

    /**
     * id: a-z, 0-9, _ or - (up to 40). everyMinutes: 15–1440 for a schedule, 0 = only on demand.
     * maxAttempts 1–5, timeoutSeconds 5–300.
     */
    record JobDefinition(String id, String label, int everyMinutes, int maxAttempts, int timeoutSeconds) {}

    /** summary: one line for the run history (up to 200 characters); data: small JSON-able details or empty. */
    record JobResult(String summary, Map<String, Object> data) {}

    List<JobDefinition> jobs();

    /** Throw to fail the run (it is retried while attempts remain). trigger: "schedule" or "manual". */
    JobResult run(String jobId, String trigger, AppContext context) throws Exception;
}
