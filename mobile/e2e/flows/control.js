const response = http.post(CONTROL + ACTION, { body: "" });
if (response.status !== 200) throw new Error(ACTION + " answered " + response.status + ": " + response.body);
