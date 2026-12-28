import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as path from 'path';

const DOMAIN_NAME = 'natuvea.com';

export class InfrStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // S3 bucket for website content
    const siteBucket = new s3.Bucket(this, 'SiteBucket', {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    });

    // Look up the hosted zone
    const hostedZone = route53.HostedZone.fromLookup(this, 'Zone', {
      domainName: DOMAIN_NAME,
    });

    // SSL certificate (must be in us-east-1 for CloudFront)
    const certificate = new acm.DnsValidatedCertificate(this, 'SiteCertificate', {
      domainName: DOMAIN_NAME,
      subjectAlternativeNames: [`www.${DOMAIN_NAME}`],
      hostedZone,
      region: 'us-east-1',
    });

    // Edge rewrites: 301 www to the apex host, 301 the retired product,
    // studio and journal pages to the home page, 301 extensionless page URLs
    // to their .html file, and serve index.html for directory URLs
    // (defaultRootObject only covers "/")
    const indexRewrite = new cloudfront.Function(this, 'IndexRewrite', {
      code: cloudfront.FunctionCode.fromInline(
        'function handler(event) {' +
          'var req = event.request;' +
          'var host = req.headers.host && req.headers.host.value;' +
          "if (host === 'www.natuvea.com') {" +
            'return {' +
              'statusCode: 301,' +
              "statusDescription: 'Moved Permanently'," +
              "headers: { location: { value: 'https://natuvea.com' + req.uri } }" +
            '};' +
          '}' +
          "var uri = req.uri;" +
          "if (uri === '/product.html' || uri === '/studio.html' ||" +
              " uri === '/journal' || uri.indexOf('/journal/') === 0) {" +
            'return {' +
              'statusCode: 301,' +
              "statusDescription: 'Moved Permanently'," +
              "headers: { location: { value: 'https://natuvea.com/' } }" +
            '};' +
          '}' +
          "if (/^\\/(contact|privacy|legal)\\/?$/.test(uri)) {" +
            'return {' +
              'statusCode: 301,' +
              "statusDescription: 'Moved Permanently'," +
              "headers: { location: { value: 'https://natuvea.com' + uri.replace(/\\/$/, '') + '.html' } }" +
            '};' +
          '}' +
          "if (req.uri.endsWith('/')) { req.uri += 'index.html'; }" +
          'return req;' +
        '}'
      ),
    });

    // Security headers. The site loads nothing from other origins and runs no
    // inline script; 'unsafe-inline' styles are the tool cards' style attributes.
    const securityHeaders = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: [
            "default-src 'none'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data:",
            "font-src 'self'",
            "base-uri 'none'",
            "form-action 'none'",
            "frame-ancestors 'none'",
          ].join('; '),
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: cdk.Duration.days(365),
          includeSubdomains: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
    });

    // CloudFront distribution
    const distribution = new cloudfront.Distribution(this, 'SiteDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeaders,
        functionAssociations: [{
          function: indexRewrite,
          eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
        }],
      },
      domainNames: [DOMAIN_NAME, `www.${DOMAIN_NAME}`],
      certificate,
      defaultRootObject: 'index.html',
      // S3 with origin access control answers 403 for missing keys;
      // surface those as a proper 404 with the site's not-found page
      errorResponses: [{
        httpStatus: 403,
        responseHttpStatus: 404,
        responsePagePath: '/404.html',
      }],
    });

    // Route53 alias records
    new route53.ARecord(this, 'SiteAliasRecord', {
      zone: hostedZone,
      recordName: DOMAIN_NAME,
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });

    new route53.ARecord(this, 'WwwAliasRecord', {
      zone: hostedZone,
      recordName: `www.${DOMAIN_NAME}`,
      target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution)),
    });

    // Deploy the built site (web/dist, produced by `npm run build` in web/) to S3.
    // Files under _astro/ have content-hashed names, so browsers may keep them
    // for a year. They go up first and old ones are not pruned, so a page never
    // points at a stylesheet that is missing.
    const site = s3deploy.Source.asset(path.join(__dirname, '../../web/dist'));
    const deployAssets = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [site],
      destinationBucket: siteBucket,
      exclude: ['*'],
      include: ['_astro/*'],
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
    });

    // Everything else keeps its name between deploys, so browsers revalidate it.
    const deploySite = new s3deploy.BucketDeployment(this, 'DeploySite', {
      sources: [site],
      destinationBucket: siteBucket,
      exclude: ['_astro/*'],
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=0, must-revalidate')],
      distribution,
      distributionPaths: ['/*'],
    });
    deploySite.node.addDependency(deployAssets);

    // Outputs
    new cdk.CfnOutput(this, 'DistributionDomainName', {
      value: distribution.distributionDomainName,
    });

    new cdk.CfnOutput(this, 'SiteUrl', {
      value: `https://${DOMAIN_NAME}`,
    });
  }
}
