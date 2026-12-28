import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { InfrStack } from '../lib/infr-stack';
import { readFileSync } from 'fs';
import * as path from 'path';

// Synthesizing needs web/dist, so build the site first (CI does).
const context = JSON.parse(readFileSync(path.join(__dirname, '../cdk.context.json'), 'utf8'));
const app = new cdk.App({ context });
const template = Template.fromStack(
  new InfrStack(app, 'TestStack', {
    env: { account: '238576302016', region: 'eu-west-2' },
    crossRegionReferences: true,
  }),
);

describe('edge function', () => {
  const [fn] = Object.values(template.findResources('AWS::CloudFront::Function'));
  const handler = new Function(`${fn.Properties.FunctionCode}; return handler;`)();
  const request = (uri: string, host = 'natuvea.com') =>
    handler({ request: { uri, headers: { host: { value: host } } } });

  test.each([
    ['/product.html', 'https://natuvea.com/'],
    ['/studio.html', 'https://natuvea.com/'],
    ['/journal', 'https://natuvea.com/'],
    ['/journal/evidence-tiers.html', 'https://natuvea.com/'],
    ['/contact', 'https://natuvea.com/contact.html'],
    ['/contact/', 'https://natuvea.com/contact.html'],
    ['/privacy', 'https://natuvea.com/privacy.html'],
    ['/legal', 'https://natuvea.com/legal.html'],
  ])('redirects %s to %s', (uri, location) => {
    const response = request(uri);
    expect(response.statusCode).toBe(301);
    expect(response.headers.location.value).toBe(location);
  });

  test('redirects www to the apex, keeping the path', () => {
    const response = request('/contact.html', 'www.natuvea.com');
    expect(response.statusCode).toBe(301);
    expect(response.headers.location.value).toBe('https://natuvea.com/contact.html');
  });

  test.each([
    ['/', '/index.html'],
    ['/contact.html', '/contact.html'],
    ['/contact-us', '/contact-us'],
    ['/_astro/site.css', '/_astro/site.css'],
  ])('serves %s from %s', (uri, served) => {
    const result = request(uri);
    expect(result.statusCode).toBeUndefined();
    expect(result.uri).toBe(served);
  });
});

test('the bucket is private', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
});

test('pages are served over HTTPS with the security headers and a real 404', () => {
  const [policyId] = Object.keys(
    template.findResources('AWS::CloudFront::ResponseHeadersPolicy', {
      Properties: {
        ResponseHeadersPolicyConfig: {
          SecurityHeadersConfig: {
            ContentSecurityPolicy: {
              ContentSecurityPolicy: Match.stringLikeRegexp("default-src 'none'; script-src 'self';"),
            },
            StrictTransportSecurity: { AccessControlMaxAgeSec: 31536000, IncludeSubdomains: false },
          },
        },
      },
    }),
  );
  expect(policyId).toBeDefined();
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: {
      DefaultCacheBehavior: {
        ViewerProtocolPolicy: 'redirect-to-https',
        ResponseHeadersPolicyId: { Ref: policyId },
      },
      CustomErrorResponses: [{ ErrorCode: 403, ResponseCode: 404, ResponsePagePath: '/404.html' }],
    },
  });
});

test('hashed assets are cached for a year and everything else is revalidated', () => {
  template.hasResourceProperties('Custom::CDKBucketDeployment', {
    Include: ['_astro/*'],
    Prune: false,
    SystemMetadata: { 'cache-control': 'public, max-age=31536000, immutable' },
  });
  template.hasResourceProperties('Custom::CDKBucketDeployment', {
    Exclude: ['_astro/*'],
    Prune: true,
    SystemMetadata: { 'cache-control': 'public, max-age=0, must-revalidate' },
  });
});
