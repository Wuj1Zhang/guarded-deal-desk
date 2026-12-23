// Feasibility check: read one Opportunity and its Quote in a single GraphQL
// request. Creates its own synthetic records and deletes them afterwards.
//
// Usage, from the repository root:
//   node --env-file=.env spikes/graphql.mjs

import {
  getAccessToken,
  request,
  requireEnv,
  withCleanup,
} from "./salesforce.mjs";

const API_PATH = "/services/data/v68.0";

const QUERY = `
  query OpportunityWithQuotes($id: ID!) {
    uiapi {
      query {
        Opportunity(where: { Id: { eq: $id } }) {
          edges {
            node {
              Id
              Name { value }
              StageName { value }
              Quotes(first: 10) {
                edges {
                  node {
                    Id
                    Name { value }
                    Status { value }
                    GrandTotal { value }
                  }
                }
              }
            }
          }
        }
      }
    }
  }`;

const myDomainUrl = requireEnv("SALESFORCE_MY_DOMAIN_URL");
const token = await getAccessToken(myDomainUrl);

function callApi(label, method, path, body) {
  return request(label, new URL(`${API_PATH}${path}`, myDomainUrl), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
}

async function queryGraphql(query, variables) {
  const { data, errors } = await callApi("graphql", "POST", "/graphql", {
    query,
    variables,
  });
  // Failed queries still return HTTP 200, so the status code is not enough.
  if (errors?.length) {
    throw new Error(`GraphQL errors: ${JSON.stringify(errors)}`);
  }
  return data.uiapi.query;
}

const opportunity = await callApi(
  "create opportunity",
  "POST",
  "/sobjects/Opportunity",
  {
    Name: "Synthetic Spike Opportunity",
    StageName: "Prospecting",
    CloseDate: "2027-01-31",
  },
);

async function readBackQuote() {
  const quote = await callApi("create quote", "POST", "/sobjects/Quote", {
    Name: "Synthetic Spike Quote",
    OpportunityId: opportunity.id,
  });

  const result = await queryGraphql(QUERY, { id: opportunity.id });
  const node = result.Opportunity.edges[0]?.node;
  const quotes = node?.Quotes.edges.map((edge) => edge.node) ?? [];
  if (quotes.length !== 1 || quotes[0].Id !== quote.id) {
    throw new Error(`Unexpected result: ${JSON.stringify(result)}`);
  }
  console.log(`\nopportunity: ${node.Name.value} (${node.StageName.value})`);
  console.log(`quote:       ${quotes[0].Name.value} (${quotes[0].Status.value})\n`);
}

// Deleting the Opportunity also deletes its Quotes. The ID is in the label so
// that a failed delete shows which record was left behind.
function deleteRecords() {
  return callApi(
    `delete opportunity ${opportunity.id}`,
    "DELETE",
    `/sobjects/Opportunity/${opportunity.id}`,
  );
}

await withCleanup(readBackQuote, deleteRecords);
